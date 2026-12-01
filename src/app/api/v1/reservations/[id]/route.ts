/**
 * GET /api/v1/reservations/{id} — escopo reservations:read.
 * Aceita o id da reserva ou o código de confirmação.
 */
import type { NextRequest } from 'next/server'
import { ApiError, unwrapRpc, withApi } from '@/lib/public-api/http.server'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  return withApi(req, { scope: 'reservations:read' }, async (ctx) => {
    let id = params.id ?? ''
    try {
      id = decodeURIComponent(id)
    } catch {
      /* já decodificado ou malformado: valida abaixo */
    }
    id = id.trim()
    if (!id || id.length > 120 || !/^[A-Za-z0-9_.:-]+$/.test(id)) {
      throw new ApiError(400, 'parameter_invalid', 'id inválido.', 'id')
    }
    const { data, error } = await ctx.svc.rpc('api_v1_reservation_get', {
      p_property_id: ctx.propertyId,
      p_id: id,
      p_include_pii: ctx.scopes.includes('guests:read'),
    })
    const r = unwrapRpc<{ data: unknown }>(data, error)
    return { body: r.data }
  })
}
