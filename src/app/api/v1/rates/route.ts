/**
 * GET /api/v1/rates?from=&to=&rate_plan_id=&room_type_id=
 * Escopo: rates:read. Planos ativos com preço por tipo de quarto e dia.
 */
import type { NextRequest } from 'next/server'
import { parseDateRange, parseId, unwrapRpc, withApi } from '@/lib/public-api/http.server'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  return withApi(req, { scope: 'rates:read' }, async (ctx) => {
    const sp = req.nextUrl.searchParams
    const { from, to } = parseDateRange(sp)
    const { data, error } = await ctx.svc.rpc('api_v1_rates', {
      p_property_id: ctx.propertyId,
      p_from: from,
      p_to: to,
      p_rate_plan_id: parseId(sp.get('rate_plan_id'), 'rate_plan_id'),
      p_room_type_id: parseId(sp.get('room_type_id'), 'room_type_id'),
    })
    const r = unwrapRpc<{ data: unknown[] }>(data, error)
    return { body: { object: 'list', url: '/api/v1/rates', data: r.data ?? [], has_more: false, next_cursor: null } }
  })
}
