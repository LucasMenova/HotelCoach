/**
 * GET /api/v1/guests?limit=&cursor=&email=&q=&updated_since=
 * Escopo: guests:read (dado pessoal — LGPD). Mais recentes primeiro.
 */
import type { NextRequest } from 'next/server'
import {
  ApiError,
  decodeCursor,
  listBody,
  parseLimit,
  parseTimestamp,
  unwrapRpc,
  withApi,
} from '@/lib/public-api/http.server'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  return withApi(req, { scope: 'guests:read' }, async (ctx) => {
    const sp = req.nextUrl.searchParams
    const cursor = decodeCursor(sp.get('cursor'), 'timestamp')
    const email = sp.get('email')?.trim() || null
    const q = sp.get('q')?.trim() || null
    if (email && (email.length > 254 || !/^[^@\s]+@[^@\s]+$/.test(email))) {
      throw new ApiError(400, 'parameter_invalid', 'email inválido.', 'email')
    }
    if (q && (q.length < 2 || q.length > 80)) {
      throw new ApiError(400, 'parameter_invalid', 'q deve ter de 2 a 80 caracteres.', 'q')
    }
    const { data, error } = await ctx.svc.rpc('api_v1_guests_list', {
      p_property_id: ctx.propertyId,
      p_limit: parseLimit(sp.get('limit'), 25, 100),
      p_after_ts: cursor?.k ?? null,
      p_after_id: cursor?.id ?? null,
      p_email: email,
      p_q: q,
      p_updated_since: parseTimestamp(sp.get('updated_since'), 'updated_since'),
    })
    return { body: listBody('/guests', unwrapRpc(data, error)) }
  })
}
