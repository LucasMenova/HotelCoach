/**
 * POST /api/public/stay/[token]/checkout — conclui o check-out expresso.
 * { nps?, rating_room?, rating_staff?, rating_cleanliness?, feedback?, settle_at_desk? }
 *
 * stay_checkout_complete: saldo zerado no dia da saída → check-out feito
 * (quarto para limpeza, folio quitado, tarefa de saída). Véspera → saída
 * agendada. Saldo em aberto + settle_at_desk → recepção finaliza. A
 * avaliação vai para reservation_post_stay_surveys (NPS).
 */
import type { NextRequest } from 'next/server'
import { errorStatus, guardToken, json, readJson, stayRpc } from '@/lib/stay/server'

export const dynamic = 'force-dynamic'

type Body = {
  nps: number
  rating_room: number
  rating_staff: number
  rating_cleanliness: number
  feedback: string
  settle_at_desk: boolean
}

const intOrNull = (v: unknown, min: number, max: number): number | null => {
  const n = Number(v)
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return null
  const i = Math.round(n)
  return i >= min && i <= max ? i : null
}

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const blocked = guardToken(req, params.token, 'write')
  if (blocked) return blocked

  const body = await readJson<Body>(req)
  const { data, error } = await stayRpc<{ ok: boolean; error?: string }>('stay_checkout_complete', {
    p_token: params.token,
    p_nps: intOrNull(body.nps, 0, 10),
    p_rating_room: intOrNull(body.rating_room, 1, 5),
    p_rating_staff: intOrNull(body.rating_staff, 1, 5),
    p_rating_cleanliness: intOrNull(body.rating_cleanliness, 1, 5),
    p_feedback: typeof body.feedback === 'string' ? body.feedback.slice(0, 1000) : null,
    p_settle_at_desk: body.settle_at_desk === true,
  })
  if (error || !data) return json({ ok: false, error: 'service_unavailable' }, 503)
  if (!data.ok) return json(data, errorStatus(data.error ?? 'unavailable'))
  return json(data)
}
