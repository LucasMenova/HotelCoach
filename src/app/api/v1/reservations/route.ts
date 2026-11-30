/**
 * GET  /api/v1/reservations — escopo reservations:read
 *      ?limit=&cursor=&status=a,b&channel=&check_in_from=&check_in_to=&updated_since=
 * POST /api/v1/reservations — escopo reservations:write, header Idempotency-Key
 *
 * Email e telefone do hóspede só aparecem para chaves com guests:read (LGPD).
 * Chave de teste: POST simula (valida, precifica, devolve livemode=false) e
 * não grava nada.
 */
import type { NextRequest } from 'next/server'
import {
  ApiError,
  decodeCursor,
  listBody,
  parseDate,
  parseEnum,
  parseEnumList,
  parseLimit,
  parseTimestamp,
  readJsonBody,
  sha256Hex,
  unwrapRpc,
  withApi,
} from '@/lib/public-api/http.server'

export const dynamic = 'force-dynamic'

const STATUSES = ['tentative', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'] as const
const CHANNELS = [
  'direct', 'booking_com', 'expedia', 'airbnb', 'decolar', 'agoda', 'walk_in', 'phone', 'whatsapp', 'email', 'other',
] as const

export async function GET(req: NextRequest) {
  return withApi(req, { scope: 'reservations:read' }, async (ctx) => {
    const sp = req.nextUrl.searchParams
    const cursor = decodeCursor(sp.get('cursor'), 'timestamp')
    const { data, error } = await ctx.svc.rpc('api_v1_reservations_list', {
      p_property_id: ctx.propertyId,
      p_limit: parseLimit(sp.get('limit'), 25, 100),
      p_after_ts: cursor?.k ?? null,
      p_after_id: cursor?.id ?? null,
      p_status: parseEnumList(sp.get('status'), STATUSES, 'status'),
      p_channel: parseEnum(sp.get('channel'), CHANNELS, 'channel'),
      p_check_in_from: parseDate(sp.get('check_in_from'), 'check_in_from'),
      p_check_in_to: parseDate(sp.get('check_in_to'), 'check_in_to'),
      p_updated_since: parseTimestamp(sp.get('updated_since'), 'updated_since'),
      p_include_pii: ctx.scopes.includes('guests:read'),
    })
    return { body: listBody('/reservations', unwrapRpc(data, error)) }
  })
}

export async function POST(req: NextRequest) {
  return withApi(req, { scope: 'reservations:write' }, async (ctx) => {
    const idempotencyKey = req.headers.get('idempotency-key')?.trim() ?? ''
    if (!idempotencyKey || idempotencyKey.length > 255) {
      throw new ApiError(400, 'idempotency_key_required', 'Envie o header Idempotency-Key (1 a 255 caracteres).', 'Idempotency-Key')
    }
    const { raw, json } = await readJsonBody(req)

    const { data, error } = await ctx.svc.rpc('api_v1_reservation_create', {
      p_property_id: ctx.propertyId,
      p_api_key_id: ctx.keyId,
      p_environment: ctx.environment,
      p_idempotency_key: idempotencyKey,
      p_request_hash: sha256Hex(raw),
      p_body: json,
      p_include_pii: ctx.scopes.includes('guests:read'),
    })
    const r = unwrapRpc<{ status: number; replayed: boolean; data: unknown }>(data, error)
    return {
      status: r.status ?? 201,
      body: r.data,
      headers: r.replayed ? { 'Idempotent-Replayed': 'true' } : undefined,
    }
  })
}
