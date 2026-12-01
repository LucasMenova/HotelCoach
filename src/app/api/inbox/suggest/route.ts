/**
 * POST /api/inbox/suggest  { property_id, conversation_id }
 *
 * Sugere a próxima resposta da recepção com Claude. A conversa é lida com a
 * sessão do usuário (inbox_thread checa o papel na propriedade). Sem chave
 * de IA (do hotel ou da plataforma) responde 404 ai_unavailable.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { anthropicKeyFor, suggestReply } from '@/lib/integrations/messaging/suggest.server'
import type { InboxThreadResponse } from '@/lib/integrations/messaging/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  let body: { property_id?: string; conversation_id?: string } = {}
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: 'Corpo inválido.' }, { status: 400 })
  }
  if (!body.property_id || !body.conversation_id) {
    return NextResponse.json({ ok: false, error: 'Requisição inválida.' }, { status: 400 })
  }

  const supabase = createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado.' }, { status: 401 })

  const { data, error } = await supabase.rpc('inbox_thread', {
    p_property_id: body.property_id,
    p_conversation_id: body.conversation_id,
  })
  if (error) return NextResponse.json({ ok: false, error: 'Sem acesso a esta propriedade.' }, { status: 403 })
  const thread = data as InboxThreadResponse
  if (!thread?.ok) return NextResponse.json({ ok: false, error: 'Conversa não encontrada.' }, { status: 404 })

  const apiKey = await anthropicKeyFor(body.property_id)
  if (!apiKey) return NextResponse.json({ ok: false, error: 'ai_unavailable' }, { status: 404 })

  const { data: prop } = await supabase.from('properties').select('name').eq('id', body.property_id).maybeSingle()
  const result = await suggestReply({
    apiKey,
    hotelName: (prop?.name as string | undefined) ?? 'hotel',
    conversation: thread.conversation,
    messages: thread.messages,
  })
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 502 })
  return NextResponse.json({ ok: true, suggestion: result.text })
}
