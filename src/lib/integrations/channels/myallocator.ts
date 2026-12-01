/**
 * Adapter MyAllocator (PMS Vendor API v201408).
 *
 * Documentação: https://myallocator.github.io/api/
 *   sandbox: https://api-sandbox.myallocator.com/pms/v201408/json
 *   prod:    https://api.myallocator.com/pms/v201408/json (MYALLOCATOR_BASE_URL)
 *
 * Credenciais:
 *   - vendor (plataforma): MYALLOCATOR_VENDOR_ID + MYALLOCATOR_VENDOR_PASSWORD
 *   - hotel: channel_connections.credentials { pin, ota_property_id }
 *
 * Sem credencial de vendor o adapter NÃO finge sucesso: toda chamada devolve
 * erro explícito ("vendor não configurado"). O MyAllocator pertence à
 * Cloudbeds e a certificação de novos vendors precisa ser confirmada.
 *
 * Webhook: o corpo é o booking normalizado abaixo (BookingPayload), assinado
 * com HMAC-SHA256 do corpo cru usando MYALLOCATOR_VENDOR_PASSWORD no header
 * X-Signature (hex).
 */
import { createHmac, timingSafeEqual } from 'crypto'
import type {
  AriPushResult, AriRow, ChannelConnection, ChannelManagerAdapter, ExternalRoomType,
  FetchBookingsResult, NormalizedBooking, WebhookParse,
} from './types'

const BASE_URL = () => process.env.MYALLOCATOR_BASE_URL || 'https://api.myallocator.com/pms/v201408/json'
const vendorId = () => process.env.MYALLOCATOR_VENDOR_ID
const vendorPassword = () => process.env.MYALLOCATOR_VENDOR_PASSWORD
const TIMEOUT_MS = 20000

export const isMockMode = (): boolean => !vendorId() || !vendorPassword()

export const VENDOR_NOT_CONFIGURED =
  'Credenciais de vendor do MyAllocator não configuradas na plataforma (MYALLOCATOR_VENDOR_ID / MYALLOCATOR_VENDOR_PASSWORD).'

// ─── Tipos legados (mantidos para as rotas de conexão/mapeamento) ─────

export type MyAllocatorCreds = { pin: string; ota_property_id: string }

export type MyAllocatorRoomType = {
  ota_room_id: string
  ota_room_name: string
  capacity: number
  rate_plans?: Array<{ rate_plan_id: string; rate_plan_name: string }>
}

/** Formato do webhook / bookingList (estilizado do MyAllocator). */
type BookingPayload = {
  ota_booking_id?: string
  ota_property_id?: string
  ota_room_id?: string
  ota_rate_plan_id?: string
  channel?: string
  channel_booking_id?: string
  check_in?: string
  check_out?: string
  guest_name?: string
  guest_email?: string
  guest_phone?: string
  adults?: number
  children?: number
  total?: number
  currency?: string
  status?: string
  notes?: string
  rooms?: Array<{ ota_room_id?: string; ota_rate_plan_id?: string; adults?: number; children?: number; total?: number }>
}

// ─── HTTP ─────────────────────────────────────────────────────────────

async function call<T = Record<string, unknown>>(
  method: string,
  creds: MyAllocatorCreds | null,
  payload: Record<string, unknown> = {},
): Promise<{ ok: boolean; data?: T; error?: string }> {
  if (isMockMode()) return { ok: false, error: VENDOR_NOT_CONFIGURED }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const body = {
      Auth: {
        VendorId: vendorId(),
        VendorPassword: vendorPassword(),
        ...(creds ? { OTAPropertyId: creds.ota_property_id, OTAPropertyPassword: creds.pin } : {}),
      },
      ...payload,
    }
    const res = await fetch(`${BASE_URL()}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      cache: 'no-store',
    })
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const json = (await res.json()) as { Success?: boolean; Errors?: Array<{ ErrorMsg?: string }> } & Record<string, unknown>
    if (json.Success === false) {
      const msg = json.Errors?.map((e) => e.ErrorMsg).filter(Boolean).join('; ')
      return { ok: false, error: msg || 'MyAllocator recusou a requisição.' }
    }
    return { ok: true, data: json as T }
  } catch (err) {
    const msg = err instanceof Error ? (err.name === 'AbortError' ? 'timeout' : err.message) : String(err)
    return { ok: false, error: `rede: ${msg}` }
  } finally {
    clearTimeout(timer)
  }
}

function credsOf(conn: ChannelConnection): MyAllocatorCreds | null {
  const pin = conn.secrets.pin
  const id = conn.otaPropertyId ?? conn.secrets.ota_property_id
  return pin && id ? { pin, ota_property_id: id } : null
}

// ─── API legada (rotas /api/channels/myallocator/*) ───────────────────

export async function vendorAuthenticate(creds: MyAllocatorCreds): Promise<{ ok: boolean; property_name?: string; error?: string }> {
  const res = await call<{ Properties?: Array<{ ota_property_id: string; name: string }> }>('vendorAuthenticate', creds)
  if (!res.ok) return { ok: false, error: res.error }
  const prop = res.data?.Properties?.find((p) => p.ota_property_id === creds.ota_property_id)
  return { ok: true, property_name: prop?.name }
}

export async function listRoomTypes(creds: MyAllocatorCreds): Promise<{ ok: boolean; room_types?: MyAllocatorRoomType[]; error?: string }> {
  const res = await call<{ RoomTypes?: MyAllocatorRoomType[] }>('roomTypeList', creds)
  if (!res.ok) return { ok: false, error: res.error }
  return { ok: true, room_types: res.data?.RoomTypes ?? [] }
}

// ─── Normalização ─────────────────────────────────────────────────────

export function normalizeMyAllocatorBooking(p: BookingPayload): NormalizedBooking | null {
  if (!p.ota_booking_id) return null
  const status = String(p.status ?? 'new').toLowerCase()
  const rooms = (p.rooms && p.rooms.length > 0 ? p.rooms : [{
    ota_room_id: p.ota_room_id, ota_rate_plan_id: p.ota_rate_plan_id,
    adults: p.adults, children: p.children, total: p.total,
  }]).map((r) => ({
    external_room_type_id: r.ota_room_id ?? null,
    external_rate_plan_id: r.ota_rate_plan_id ?? null,
    adults: Number(r.adults ?? 1) || 1,
    children: Number(r.children ?? 0) || 0,
    total: r.total ?? null,
  }))
  return {
    cm_booking_id: String(p.ota_booking_id),
    status: status.startsWith('cancel') ? 'cancelled' : status.startsWith('modif') ? 'modified' : 'new',
    ota_name: p.channel ?? null,
    ota_code: p.channel_booking_id ?? String(p.ota_booking_id),
    check_in: p.check_in,
    check_out: p.check_out,
    total: p.total ?? null,
    currency: p.currency ?? 'BRL',
    notes: p.notes ?? null,
    guest: { name: p.guest_name ?? null, email: p.guest_email ?? null, phone: p.guest_phone ?? null },
    rooms,
  }
}

function verifyHmac(rawBody: string, signature: string | null): boolean {
  const secret = vendorPassword()
  if (!secret || !signature) return false
  const computed = createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(computed)
  const b = Buffer.from(signature.trim().toLowerCase())
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Assinatura dispensada só em desenvolvimento local, nunca em produção/preview. */
function unsignedAllowed(): boolean {
  return process.env.NODE_ENV === 'development' && !process.env.VERCEL_ENV && isMockMode()
}

// ─── Adapter ──────────────────────────────────────────────────────────

export const myAllocatorAdapter: ChannelManagerAdapter = {
  id: 'myallocator',
  name: 'MyAllocator',

  missingConfig(conn) {
    if (isMockMode()) return VENDOR_NOT_CONFIGURED
    if (!credsOf(conn)) return 'Informe o PIN e o Property ID do MyAllocator na conexão.'
    return null
  },

  async testConnection(conn) {
    const creds = credsOf(conn)
    if (!creds) return { ok: false, error: 'PIN ou Property ID ausente.' }
    const r = await vendorAuthenticate(creds)
    return r.ok ? { ok: true, detail: r.property_name ?? 'Propriedade autenticada.' } : { ok: false, error: r.error ?? 'Falha na autenticação.' }
  },

  async listRoomTypes(conn) {
    const creds = credsOf(conn)
    if (!creds) return { ok: false, error: 'PIN ou Property ID ausente.' }
    const r = await listRoomTypes(creds)
    if (!r.ok) return { ok: false, error: r.error }
    const roomTypes: ExternalRoomType[] = (r.room_types ?? []).map((rt) => ({
      id: rt.ota_room_id, name: rt.ota_room_name, capacity: rt.capacity,
      ratePlans: (rt.rate_plans ?? []).map((p) => ({ id: p.rate_plan_id, name: p.rate_plan_name })),
    }))
    return { ok: true, roomTypes }
  },

  async pushAri(conn, rows: AriRow[]): Promise<AriPushResult> {
    const creds = credsOf(conn)
    if (!creds) return { ok: false, accepted: 0, rejected: 0, error: 'PIN ou Property ID ausente.' }
    if (rows.length === 0) return { ok: true, accepted: 0, rejected: 0 }
    const BATCH = 1000
    let accepted = 0
    let rejected = 0
    for (let i = 0; i < rows.length; i += BATCH) {
      const updates = rows.slice(i, i + BATCH).map((r) => ({
        ota_room_id: r.external_room_type_id,
        ota_rate_plan_id: r.external_rate_plan_id ?? undefined,
        StartDate: r.date,
        EndDate: r.date,
        Units: Math.max(0, r.availability),
        Rate: r.rate ?? undefined,
        Closed: r.stop_sell,
        ClosedForArrival: r.closed_to_arrival,
        ClosedForDeparture: r.closed_to_departure,
        MinLOS: r.min_stay,
        MaxLOS: r.max_stay ?? undefined,
      }))
      const res = await call<{ Accepted?: number; Rejected?: number }>('ariUpdate', creds, { Updates: updates })
      if (!res.ok) return { ok: false, accepted, rejected, error: res.error }
      accepted += res.data?.Accepted ?? updates.length
      rejected += res.data?.Rejected ?? 0
    }
    return { ok: true, accepted, rejected }
  },

  async fetchBookings(conn, opts): Promise<FetchBookingsResult> {
    const creds = credsOf(conn)
    if (!creds) return { ok: false, bookings: [], error: 'PIN ou Property ID ausente.' }
    const res = await call<{ Bookings?: BookingPayload[] }>('bookingList', creds, {
      Since: opts?.sinceIso, Limit: 200,
    })
    if (!res.ok) return { ok: false, bookings: [], error: res.error }
    const bookings = (res.data?.Bookings ?? [])
      .map(normalizeMyAllocatorBooking)
      .filter((b): b is NormalizedBooking => b !== null)
    return { ok: true, bookings }
  },

  async parseWebhook({ rawBody, headers }): Promise<WebhookParse> {
    if (!verifyHmac(rawBody, headers.get('x-signature')) && !unsignedAllowed()) {
      return { ok: false, status: 401, error: 'invalid_signature' }
    }
    let payload: BookingPayload
    try {
      payload = JSON.parse(rawBody) as BookingPayload
    } catch {
      return { ok: false, status: 400, error: 'invalid_json' }
    }
    const booking = normalizeMyAllocatorBooking(payload)
    if (!booking || !payload.ota_property_id) {
      return { ok: false, status: 400, error: 'missing_required_fields' }
    }
    return { ok: true, otaPropertyId: String(payload.ota_property_id), bookings: [booking], pull: false }
  },
}
