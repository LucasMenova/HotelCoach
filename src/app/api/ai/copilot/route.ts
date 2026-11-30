// POST /api/ai/copilot — "Pergunte ao Mobius".
//
// Body: { propertyId, threadId?, message }
// Guarda: sessão + papel owner/manager (requirePropertyManager).
// Chave: integração `ai` do hotel ou ANTHROPIC_API_KEY; sem chave → 503 no_key.
// Ferramentas somente-leitura sobre RPCs (src/lib/ai/copilot.server.ts),
// executadas com a sessão do usuário. Cada volta é salva (ai_chat_save_turn).
import { NextRequest, NextResponse } from 'next/server'
import { requirePropertyManager } from '@/lib/ai/route-auth.server'
import { resolveAnthropicKey } from '@/lib/ai/anthropic.server'
import { runCopilot, type CopilotHistoryItem } from '@/lib/ai/copilot.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest) {
  let body: { propertyId?: unknown; threadId?: unknown; message?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
  }

  const auth = await requirePropertyManager(body.propertyId)
  if (!auth.ok) return auth.response
  const { supabase, user } = auth.ctx
  const propertyId = body.propertyId as string

  const message = typeof body.message === 'string' ? body.message.trim() : ''
  if (!message) return NextResponse.json({ error: 'Escreva uma pergunta.' }, { status: 400 })
  if (message.length > 2000) return NextResponse.json({ error: 'Pergunta longa demais (máx. 2.000 caracteres).' }, { status: 400 })
  const threadId = typeof body.threadId === 'string' && UUID_RE.test(body.threadId) ? body.threadId : null

  const key = await resolveAnthropicKey(propertyId)
  if (!key) return NextResponse.json({ error: 'no_key' }, { status: 503 })

  // Histórico da conversa (só texto; últimas 16 mensagens).
  let history: CopilotHistoryItem[] = []
  if (threadId) {
    const { data, error } = await supabase.rpc('ai_chat_messages', { p_property_id: propertyId, p_thread_id: threadId })
    const res = data as { ok?: boolean; messages?: { role: 'user' | 'assistant'; content: string }[] } | null
    if (error || !res?.ok) return NextResponse.json({ error: 'Conversa não encontrada.' }, { status: 404 })
    history = (res.messages ?? []).slice(-16).map((m) => ({ role: m.role, content: m.content }))
  }

  const [{ data: prop }, { data: profile }] = await Promise.all([
    supabase.from('properties').select('name').eq('id', propertyId).maybeSingle(),
    supabase.from('profiles').select('name').eq('auth_user_id', user.id).maybeSingle(),
  ])
  const userName = (profile?.name as string | undefined)?.split(/\s+/)[0] ?? 'gerente'

  const result = await runCopilot({
    apiKey: key.apiKey,
    supabase,
    propertyId,
    hotelName: (prop?.name as string | undefined) ?? 'o hotel',
    userName,
    history,
    message,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })

  const { data: saved, error: saveErr } = await supabase.rpc('ai_chat_save_turn', {
    p_property_id: propertyId,
    p_thread_id: threadId,
    p_user_text: message,
    p_assistant_text: result.text,
    p_tool_calls: result.toolCalls,
    p_proposals: result.proposals,
    p_model: result.model,
    p_key_source: key.source,
    p_input_tokens: result.inputTokens,
    p_output_tokens: result.outputTokens,
  })
  const savedRes = saved as { ok?: boolean; thread_id?: string; assistant_message_id?: string } | null
  if (saveErr || !savedRes?.ok) console.error('[copilot] falha ao salvar a conversa:', saveErr?.message)

  return NextResponse.json({
    threadId: savedRes?.thread_id ?? threadId,
    saved: !!savedRes?.ok,
    message: {
      id: savedRes?.assistant_message_id ?? null,
      role: 'assistant',
      content: result.text,
      tool_calls: result.toolCalls,
      proposals: result.proposals,
      model: result.model,
    },
  })
}
