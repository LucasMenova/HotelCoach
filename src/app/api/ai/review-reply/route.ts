// POST /api/ai/review-reply — rascunho de resposta a uma avaliação pós-estadia.
//
// Body: { propertyId, surveyId }
// Contexto: ai_review_context (somente-leitura; só primeiro nome do hóspede).
// O rascunho é salvo como 'draft' (ai_review_reply_save) — publicar/aprovar
// é sempre um passo humano na tela da avaliação.
import { NextRequest, NextResponse } from 'next/server'
import { requirePropertyManager } from '@/lib/ai/route-auth.server'
import { resolveAnthropicKey } from '@/lib/ai/anthropic.server'
import { writeReviewReply } from '@/lib/ai/brief.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  let body: { propertyId?: unknown; surveyId?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
  }
  const auth = await requirePropertyManager(body.propertyId)
  if (!auth.ok) return auth.response
  const { supabase } = auth.ctx
  const propertyId = body.propertyId as string
  const surveyId = typeof body.surveyId === 'string' ? body.surveyId.slice(0, 80) : ''
  if (!surveyId) return NextResponse.json({ error: 'surveyId obrigatório' }, { status: 400 })

  const key = await resolveAnthropicKey(propertyId)
  if (!key) return NextResponse.json({ error: 'no_key' }, { status: 503 })

  const { data, error } = await supabase.rpc('ai_review_context', { p_property_id: propertyId, p_survey_id: surveyId })
  const ctx = (data as { ok?: boolean; context?: Record<string, unknown> } | null)?.context
  if (error || !ctx) return NextResponse.json({ error: 'Avaliação não encontrada.' }, { status: 404 })
  if (ctx.status !== 'responded') {
    return NextResponse.json({ error: 'A avaliação ainda não foi respondida pelo hóspede.' }, { status: 409 })
  }

  const res = await writeReviewReply(key.apiKey, ctx)
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status })

  const { data: saved, error: saveErr } = await supabase.rpc('ai_review_reply_save', {
    p_property_id: propertyId,
    p_survey_id: surveyId,
    p_draft: res.text,
    p_status: 'draft',
    p_model: res.model,
    p_key_source: key.source,
    p_input_tokens: res.inputTokens,
    p_output_tokens: res.outputTokens,
  })
  const reply = (saved as { ok?: boolean; reply?: unknown } | null)?.reply
  if (saveErr || !reply) {
    return NextResponse.json({ error: 'Não foi possível salvar o rascunho. Tente de novo em um momento.' }, { status: 500 })
  }
  return NextResponse.json({ reply })
}
