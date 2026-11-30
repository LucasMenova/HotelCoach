/**
 * GET /api/v1/rooms?limit=&cursor=&room_type_id=&status=
 * Escopo: rooms:read. Ordenado por número do quarto.
 */
import type { NextRequest } from 'next/server'
import {
  decodeCursor,
  listBody,
  parseEnum,
  parseId,
  parseLimit,
  unwrapRpc,
  withApi,
} from '@/lib/public-api/http.server'

export const dynamic = 'force-dynamic'

const ROOM_STATUS = ['available', 'occupied', 'reserved', 'cleaning', 'maintenance', 'out_of_order'] as const

export async function GET(req: NextRequest) {
  return withApi(req, { scope: 'rooms:read' }, async (ctx) => {
    const sp = req.nextUrl.searchParams
    const cursor = decodeCursor(sp.get('cursor'), 'text')
    const { data, error } = await ctx.svc.rpc('api_v1_rooms_list', {
      p_property_id: ctx.propertyId,
      p_limit: parseLimit(sp.get('limit'), 50, 100),
      p_after_number: cursor?.k ?? null,
      p_after_id: cursor?.id ?? null,
      p_room_type_id: parseId(sp.get('room_type_id'), 'room_type_id'),
      p_status: parseEnum(sp.get('status'), ROOM_STATUS, 'status'),
    })
    return { body: listBody('/rooms', unwrapRpc(data, error)) }
  })
}
