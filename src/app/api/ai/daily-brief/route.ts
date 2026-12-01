// POST /api/ai/daily-brief — gera (ou regenera) o resumo diário do gerente.
//
// Body: { propertyId, date? }
// Fatos: ai_brief_facts (somente-leitura, sessão do usuário).
// Texto: Claude com a chave do hotel/plataforma; sem chave, texto
// determinístico. Persistido em ai_daily_briefs via ai_daily_brief_save.
// Leitura do resumo salvo é direta pelo cliente (RPC ai_daily_brief_get).
import { NextRequest, NextResponse } from 'next/server'
import { requirePropertyManager } from '@/lib/ai/route-auth.server'
import { resolveAnthropicKey, todayBR } from '@/lib/ai/anthropic.server'
import { writeBrief } from '@/lib/ai/brief.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  let body: { propertyId?: unknown; date?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
  }
  const auth = await requirePropertyManager(body.propertyId)
  if (!auth.ok) return auth.response
  const { supabase } = auth.ctx
  const propertyId = body.propertyId as string
  const date = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : todayBR()

  const { data, error } = await supabase.rpc('ai_brief_facts', { p_property_id: propertyId, p_date: date })
  const facts = (data as { facts?: Record<string, unknown> } | null)?.facts
  if (error || !facts) return NextResponse.json({ error: 'Não foi possível ler os dados do dia.' }, { status: 500 })

  const key = await resolveAnthropicKey(propertyId)
  const brief = await writeBrief(key?.apiKey ?? null, facts)

  const { data: saved, error: saveErr } = await supabase.rpc('ai_daily_brief_save', {
    p_property_id: propertyId,
    p_date: date,
    p_content: brief.text,
    p_facts: facts,
    p_model: brief.model,
    p_key_source: brief.fromAi ? key?.source ?? null : 'template',
    p_input_tokens: brief.inputTokens,
    p_output_tokens: brief.outputTokens,
  })
  if (saveErr || !(saved as { ok?: boolean } | null)?.ok) {
    return NextResponse.json({ error: 'Não foi possível salvar o resumo. Tente de novo em um momento.' }, { status: 500 })
  }
  return NextResponse.json({
    brief: { brief_date: date, content: brief.text, model: brief.model, facts },
    fromAi: brief.fromAi,
    warning: brief.error ?? null,
  })
}
