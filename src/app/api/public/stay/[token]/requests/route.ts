/**
 * POST /api/public/stay/[token]/requests — solicitação do hóspede.
 * { category, item_code, note?, preferred_time? }
 *
 * Governança e itens viram housekeeping_tasks; manutenção vira
 * maintenance_tickets (stay_request_create). Pré-chegada: registra o
 * pedido especial na reserva.
 */
import type { NextRequest } from 'next/server'
import { errorStatus, guardToken, json, readJson, stayRpc } from '@/lib/stay/server'

export const dynamic = 'force-dynamic'

type Body = { category: string; item_code: string; note: string; preferred_time: string }

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const blocked = guardToken(req, params.token, 'write')
  if (blocked) return blocked

  const body = await readJson<Body>(req)
  if (typeof body.category !== 'string' || typeof body.item_code !== 'string') {
    return json({ ok: false, error: 'invalid_request' }, 400)
  }

  const { data, error } = await stayRpc<{ ok: boolean; error?: string }>('stay_request_create', {
    p_token: params.token,
    p_category: body.category.slice(0, 32),
    p_item_code: body.item_code.slice(0, 32),
    p_note: typeof body.note === 'string' ? body.note.slice(0, 500) : null,
    p_preferred_time: typeof body.preferred_time === 'string' ? body.preferred_time.slice(0, 40) : null,
  })
  if (error || !data) return json({ ok: false, error: 'service_unavailable' }, 503)
  if (!data.ok) return json(data, errorStatus(data.error ?? 'unavailable'))
  return json(data)
}
