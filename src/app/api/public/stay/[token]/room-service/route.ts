/**
 * POST /api/public/stay/[token]/room-service — pedido ao quarto.
 * { outlet_id, items: [{ menu_item_id, quantity, note? }], notes? }
 *
 * Cria a comanda (fb_orders "RS###", enviada à cozinha) com os itens do
 * cardápio F&B e lança o total na conta do quarto (stay_room_service_order).
 */
import type { NextRequest } from 'next/server'
import { errorStatus, guardToken, json, readJson, rpcErrorCode, stayRpc } from '@/lib/stay/server'

export const dynamic = 'force-dynamic'

type Line = { menu_item_id: string; quantity: number; note?: string }
type Body = { outlet_id: string; items: Line[]; notes: string }

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const blocked = guardToken(req, params.token, 'write')
  if (blocked) return blocked

  const body = await readJson<Body>(req)
  if (typeof body.outlet_id !== 'string' || !Array.isArray(body.items) || body.items.length === 0 || body.items.length > 30) {
    return json({ ok: false, error: 'invalid_request' }, 400)
  }
  const items = body.items
    .filter((l): l is Line => !!l && typeof l.menu_item_id === 'string')
    .map((l) => ({
      menu_item_id: l.menu_item_id.slice(0, 80),
      quantity: Math.min(Math.max(Math.floor(Number(l.quantity) || 1), 1), 20),
      note: typeof l.note === 'string' ? l.note.slice(0, 200) : null,
    }))
  if (items.length === 0) return json({ ok: false, error: 'empty_order' }, 400)

  const { data, error } = await stayRpc<{ ok: boolean; error?: string }>('stay_room_service_order', {
    p_token: params.token,
    p_outlet_id: body.outlet_id.slice(0, 80),
    p_items: items,
    p_notes: typeof body.notes === 'string' ? body.notes.slice(0, 300) : null,
  })
  if (error) {
    const code = rpcErrorCode(error)
    return json({ ok: false, error: code }, errorStatus(code))
  }
  if (!data) return json({ ok: false, error: 'service_unavailable' }, 503)
  if (!data.ok) return json(data, errorStatus(data.error ?? 'unavailable'))
  return json(data)
}
