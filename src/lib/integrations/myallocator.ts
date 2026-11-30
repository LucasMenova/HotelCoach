/**
 * MyAllocator API Client (PMS Vendor Integration v201408)
 * ========================================================
 *
 * Wrapper do Mobius Hotel pra API REST/JSON do MyAllocator. Implementa o que
 * precisamos pra channel management:
 *
 *   - vendorAuthenticate    valida credenciais (Mobius Hotel + property)
 *   - propertyList          lista propriedades vinculadas a um hotel
 *   - roomTypeList          lista tipos de quarto da property no MyAllocator
 *   - ariUpdate             push de Availability/Rates/Inventory (90 dias)
 *   - bookingList           pull de reservas (failsafe; webhook é o caminho ok)
 *
 * Documentação: https://myallocator.github.io/api/
 *
 * Modos de operação:
 *   - REAL: usa MYALLOCATOR_VENDOR_ID + MYALLOCATOR_VENDOR_PASSWORD do env
 *   - MOCK: se env vars ausentes, retorna respostas fake estruturalmente
 *           válidas. Permite desenvolver UI/fluxo sem credenciais aprovadas.
 *
 * Endpoints (ambiente):
 *   - sandbox: https://api-sandbox.myallocator.com/pms/v201408/json
 *   - prod:    https://api.myallocator.com/pms/v201408/json
 *
 * O ambiente é controlado por MYALLOCATOR_BASE_URL no env. Default: prod.
 *
 * Observações:
 *   - Todos os métodos retornam { ok: boolean, data? , error? }.
 *   - Erros HTTP/5xx → ok=false + error string. Nunca jogam.
 *   - Logs ficam por conta do caller (channel_log_sync RPC).
 */

const VENDOR_ID = process.env.MYALLOCATOR_VENDOR_ID
const VENDOR_PASSWORD = process.env.MYALLOCATOR_VENDOR_PASSWORD
const BASE_URL = process.env.MYALLOCATOR_BASE_URL || 'https://api.myallocator.com/pms/v201408/json'

export const isMockMode = (): boolean => !VENDOR_ID || !VENDOR_PASSWORD

// ─── Tipos ────────────────────────────────────────────────────────────

export type MyAllocatorCreds = {
  /** PIN da hotelaria, gerado no painel MyAllocator */
  pin: string
  /** ID da property no MyAllocator (mesmo conceito de "ota_property_id") */
  ota_property_id: string
}

export type MyAllocatorRoomType = {
  ota_room_id: string
  ota_room_name: string
  capacity: number
  rate_plans?: Array<{
    rate_plan_id: string
    rate_plan_name: string
  }>
}

export type ARIRow = {
  /** Mobius Hotel room_type_id (Mobius Hotel interno) */
  domus_room_type_id: string
  /** Mapeado pro MyAllocator */
  ota_room_id: string
  ota_rate_plan_id?: string
  /** YYYY-MM-DD */
  date: string
  units: number
  price: number
  /** stop sell, min stay, max stay */
  closed?: boolean
  min_stay?: number
  max_stay?: number
}

export type ARIPushResult = {
  ok: boolean
  accepted?: number
  rejected?: number
  error?: string
}

export type Booking = {
  ota_booking_id: string
  ota_property_id: string
  ota_room_id: string
  channel: string  // ex: "Booking.com", "Airbnb"
  check_in: string  // YYYY-MM-DD
  check_out: string
  guest_name: string
  guest_email?: string
  guest_phone?: string
  adults: number
  children?: number
  total: number
  currency: string
  status: 'new' | 'modified' | 'cancelled'
  created_at: string
}

// ─── HTTP helper ──────────────────────────────────────────────────────

async function call<T = unknown>(
  method: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; data?: T; error?: string; raw?: unknown }> {
  if (isMockMode()) {
    return mockResponse(method, payload) as { ok: boolean; data?: T; error?: string; raw?: unknown }
  }

  try {
    const body = {
      Auth: {
        VendorId: VENDOR_ID!,
        VendorPassword: VENDOR_PASSWORD!,
        ...payload.auth as Record<string, unknown> ?? {},
      },
      ...payload,
    }

    const res = await fetch(`${BASE_URL}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status} ${res.statusText}` }
    }

    const json = await res.json() as { Success?: boolean; Errors?: unknown[] } & Record<string, unknown>
    if (json.Success === false) {
      const errs = (json.Errors as Array<{ ErrorMsg?: string }> | undefined)?.map(e => e.ErrorMsg).filter(Boolean)
      return { ok: false, error: errs?.join('; ') || 'unknown error', raw: json }
    }
    return { ok: true, data: json as T, raw: json }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `network: ${msg}` }
  }
}

// ─── Mock responses (usadas quando vendor creds ausentes) ─────────────

function mockResponse(method: string, payload: Record<string, unknown>): {
  ok: boolean; data?: unknown; error?: string
} {
  // Retorna estruturas válidas pra UI desenvolver sem creds aprovadas.
  switch (method) {
    case 'vendorAuthenticate':
      return { ok: false, error: 'vendor_not_configured (mock mode)' }
    case 'propertyList':
      return {
        ok: true,
        data: {
          Success: true,
          Properties: [
            { ota_property_id: 'mock-prop-1', name: 'Mock Hotel A' },
          ],
        },
      }
    case 'roomTypeList':
      return {
        ok: true,
        data: {
          Success: true,
          RoomTypes: [
            { ota_room_id: 'mock-room-std',  ota_room_name: 'Standard',   capacity: 2 },
            { ota_room_id: 'mock-room-suite',ota_room_name: 'Suite',       capacity: 3 },
            { ota_room_id: 'mock-room-fam',  ota_room_name: 'Família',     capacity: 4 },
          ],
        },
      }
    case 'ariUpdate':
      return {
        ok: true,
        data: { Success: true, Accepted: (payload.Updates as unknown[] | undefined)?.length ?? 0, Rejected: 0 },
      }
    case 'bookingList':
      return { ok: true, data: { Success: true, Bookings: [] } }
    default:
      return { ok: false, error: `mock_unknown_method:${method}` }
  }
}

// ─── Métodos públicos ─────────────────────────────────────────────────

/**
 * Valida que (pin, ota_property_id) batem com algum hotel real do MyAllocator.
 * Retorna o nome da propriedade se OK.
 */
export async function vendorAuthenticate(creds: MyAllocatorCreds): Promise<{
  ok: boolean
  property_name?: string
  error?: string
}> {
  const res = await call<{ Properties?: Array<{ ota_property_id: string; name: string }> }>(
    'vendorAuthenticate',
    { auth: { OTAPropertyId: creds.ota_property_id, OTAPropertyPassword: creds.pin } },
  )
  if (!res.ok) return { ok: false, error: res.error }
  const prop = res.data?.Properties?.find(p => p.ota_property_id === creds.ota_property_id)
  return { ok: true, property_name: prop?.name }
}

/**
 * Lista RoomTypes da property no MyAllocator. Usado pra UI de mapping.
 */
export async function listRoomTypes(creds: MyAllocatorCreds): Promise<{
  ok: boolean
  room_types?: MyAllocatorRoomType[]
  error?: string
}> {
  const res = await call<{ RoomTypes?: MyAllocatorRoomType[] }>(
    'roomTypeList',
    { auth: { OTAPropertyId: creds.ota_property_id, OTAPropertyPassword: creds.pin } },
  )
  if (!res.ok) return { ok: false, error: res.error }
  return { ok: true, room_types: res.data?.RoomTypes ?? [] }
}

/**
 * Push de ARI (Availability/Rates/Inventory) — núcleo da sincronização.
 * Recebe lista de updates (até ~365 dias × N quartos) e empurra em uma chamada.
 */
export async function ariUpdate(
  creds: MyAllocatorCreds,
  rows: ARIRow[],
): Promise<ARIPushResult> {
  if (rows.length === 0) return { ok: true, accepted: 0, rejected: 0 }

  const updates = rows.map(r => ({
    ota_room_id: r.ota_room_id,
    ota_rate_plan_id: r.ota_rate_plan_id,
    StartDate: r.date,
    EndDate: r.date,
    Units: r.units,
    Rate: r.price,
    Closed: !!r.closed,
    MinLOS: r.min_stay,
    MaxLOS: r.max_stay,
  }))

  const res = await call<{ Accepted?: number; Rejected?: number }>(
    'ariUpdate',
    {
      auth: { OTAPropertyId: creds.ota_property_id, OTAPropertyPassword: creds.pin },
      Updates: updates,
    },
  )
  if (!res.ok) return { ok: false, error: res.error }
  return {
    ok: true,
    accepted: res.data?.Accepted ?? rows.length,
    rejected: res.data?.Rejected ?? 0,
  }
}

/**
 * Pull de bookings — usado como fallback quando webhooks falham, ou no
 * primeiro setup pra puxar reservas pré-existentes.
 */
export async function listBookings(
  creds: MyAllocatorCreds,
  opts?: { since?: string; limit?: number },
): Promise<{ ok: boolean; bookings?: Booking[]; error?: string }> {
  const res = await call<{ Bookings?: Booking[] }>(
    'bookingList',
    {
      auth: { OTAPropertyId: creds.ota_property_id, OTAPropertyPassword: creds.pin },
      Since: opts?.since,
      Limit: opts?.limit ?? 50,
    },
  )
  if (!res.ok) return { ok: false, error: res.error }
  return { ok: true, bookings: res.data?.Bookings ?? [] }
}
