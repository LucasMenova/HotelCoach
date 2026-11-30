/**
 * GET /api/v1/availability?from=AAAA-MM-DD&to=AAAA-MM-DD&room_type_id=
 * Escopo: availability:read. Intervalo inclusivo, máximo 92 dias.
 */
import type { NextRequest } from 'next/server'
import { parseDateRange, parseId, unwrapRpc, withApi } from '@/lib/public-api/http.server'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  return withApi(req, { scope: 'availability:read' }, async (ctx) => {
    const sp = req.nextUrl.searchParams
    const { from, to } = parseDateRange(sp)
    const { data, error } = await ctx.svc.rpc('api_v1_availability', {
      p_property_id: ctx.propertyId,
      p_from: from,
      p_to: to,
      p_room_type_id: parseId(sp.get('room_type_id'), 'room_type_id'),
    })
    const r = unwrapRpc<{ data: unknown }>(data, error)
    return { body: r.data }
  })
}
