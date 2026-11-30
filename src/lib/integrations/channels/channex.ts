/**
 * Adapter Channex.io (channel manager API-first para PMS).
 *
 * Endpoints confirmados na documentação (docs.channex.io, 11/2026):
 *   Base        staging  https://staging.channex.io/api/v1
 *               produção https://app.channex.io/api/v1 (sobrescreva com
 *               config.api_base_url ou CHANNEX_BASE_URL se o contrato indicar outro host)
 *   Auth        header `user-api-key: <chave>`
 *   ARI         POST /availability  { values: [{ property_id, room_type_id, date_from, date_to, availability }] }
 *               POST /restrictions  { values: [{ property_id, rate_plan_id, date_from, date_to, rate,
 *                                                stop_sell, closed_to_arrival, closed_to_departure,
 *                                                min_stay_arrival, max_stay }] }
 *               200 com meta.warnings para valores recusados; limite de 10 req/min por propriedade
 *               em cada endpoint → enviamos faixas de datas consolidadas, poucas chamadas.
 *   Reservas    GET  /booking_revisions/feed?filter[property_id]=…   (revisões não confirmadas)
 *               POST /booking_revisions/:id/ack                       (confirma gravação)
 *   Webhook     evento `booking` (new/modified/cancelled) com { booking_id, revision_id, property_id };
 *               o PMS busca a revisão no feed e dá ack. Autenticamos o webhook com um header
 *               próprio configurado no Channex (`x-mobius-webhook-token`).
 *   Catálogo    GET /properties/:id · GET /room_types?filter[property_id] · GET /rate_plans?filter[property_id]
 *
 * Credenciais (property_integrations kind=channel_manager provider=channex):
 *   config.property_id (UUID da propriedade no Channex), config.api_base_url (opcional)
 *   secrets.api_key, secrets.webhook_token
 *   Fallback de plataforma: CHANNEX_API_KEY / CHANNEX_WEBHOOK_TOKEN.
 */
import { timingSafeEqual } from 'crypto'
import type {
  AriPushResult, AriRow, ChannelConnection, ChannelManagerAdapter, ExternalRoomType,
  FetchBookingsResult, NormalizedBooking, WebhookParse,
} from './types'

const TIMEOUT_MS = 20000
const MAX_VALUES_PER_REQUEST = 1000

function baseUrl(conn: ChannelConnection): string {
  const fromConfig = typeof conn.config.api_base_url === 'string' ? conn.config.api_base_url : ''
  const fromEnv = process.env.CHANNEX_BASE_URL ?? ''
  const base = fromConfig || fromEnv || (conn.mode === 'live' ? 'https://app.channex.io/api/v1' : 'https://staging.channex.io/api/v1')
  return base.replace(/\/+$/, '')
}

function apiKey(conn: ChannelConnection): string | null {
  return conn.secrets.api_key || process.env.CHANNEX_API_KEY || null
}

function propertyId(conn: ChannelConnection): string | null {
  const fromConfig = typeof conn.config.property_id === 'string' ? conn.config.property_id : ''
  return conn.otaPropertyId || fromConfig || null
}

type JsonApi<T> = { data?: T; meta?: { message?: string; warnings?: unknown[] }; errors?: unknown }

async function request<T>(
  conn: ChannelConnection,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<{ ok: boolean; status: number; json?: JsonApi<T>; error?: string }> {
  const key = apiKey(conn)
  if (!key) return { ok: false, status: 0, error: 'API key do Channex ausente.' }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${baseUrl(conn)}${path}`, {
      method,
      headers: { 'user-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
      cache: 'no-store',
    })
    const text = await res.text()
    let json: JsonApi<T> | undefined
    try { json = text ? (JSON.parse(text) as JsonApi<T>) : undefined } catch { json = undefined }
    if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, json, error: 'Chave do Channex recusada.' }
    if (res.status === 429) return { ok: false, status: res.status, json, error: 'Limite de requisições do Channex atingido. Nova tentativa no próximo ciclo.' }
    if (!res.ok) return { ok: false, status: res.status, json, error: `Channex respondeu HTTP ${res.status}.` }
    return { ok: true, status: res.status, json }
  } catch (err) {
    const msg = err instanceof Error ? (err.name === 'AbortError' ? 'timeout' : err.message) : String(err)
    return { ok: false, status: 0, error: `rede: ${msg}` }
  } finally {
    clearTimeout(timer)
  }
}

function addDay(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** Agrupa noites consecutivas com os mesmos valores numa faixa date_from/date_to. */
function compress<T extends Record<string, unknown>>(
  items: { key: string; date: string; value: T }[],
): { key: string; date_from: string; date_to: string; value: T }[] {
  const out: { key: string; date_from: string; date_to: string; value: T }[] = []
  const sorted = [...items].sort((a, b) => (a.key === b.key ? a.date.localeCompare(b.date) : a.key.localeCompare(b.key)))
  for (const it of sorted) {
    const last = out[out.length - 1]
    if (last && last.key === it.key && addDay(last.date_to) === it.date && JSON.stringify(last.value) === JSON.stringify(it.value)) {
      last.date_to = it.date
    } else {
      out.push({ key: it.key, date_from: it.date, date_to: it.date, value: it.value })
    }
  }
  return out
}

async function postValues(conn: ChannelConnection, path: string, values: Record<string, unknown>[]) {
  let warnings = 0
  const messages: string[] = []
  for (let i = 0; i < values.length; i += MAX_VALUES_PER_REQUEST) {
    const chunk = values.slice(i, i + MAX_VALUES_PER_REQUEST)
    const r = await request<unknown>(conn, 'POST', path, { values: chunk })
    if (!r.ok) return { ok: false, warnings, messages, error: r.error }
    const w = r.json?.meta?.warnings ?? []
    warnings += w.length
    for (const item of w.slice(0, 3)) messages.push(typeof item === 'string' ? item : JSON.stringify(item).slice(0, 200))
  }
  return { ok: true, warnings, messages }
}

// ─── Normalização da revisão de reserva ───────────────────────────────

type RevisionAttributes = {
  booking_id?: string
  property_id?: string
  status?: string
  ota_name?: string
  ota_reservation_code?: string
  arrival_date?: string
  departure_date?: string
  amount?: string | number
  currency?: string
  notes?: string
  customer?: { name?: string; surname?: string; mail?: string; phone?: string }
  rooms?: Array<{
    room_type_id?: string
    rate_plan_id?: string
    amount?: string | number
    occupancy?: { adults?: number; children?: number; infants?: number }
    days?: Record<string, string | number>
  }>
}

export function normalizeChannexRevision(rev: { id?: string; attributes?: RevisionAttributes }): NormalizedBooking | null {
  const a = rev.attributes ?? {}
  if (!a.booking_id) return null
  const status = String(a.status ?? 'new').toLowerCase()
  const fullName = [a.customer?.name, a.customer?.surname].filter(Boolean).join(' ').trim()
  return {
    cm_booking_id: a.booking_id,
    revision_id: rev.id ?? null,
    status: status.startsWith('cancel') ? 'cancelled' : status.startsWith('modif') ? 'modified' : 'new',
    ota_name: a.ota_name ?? null,
    ota_code: a.ota_reservation_code ?? null,
    check_in: a.arrival_date,
    check_out: a.departure_date,
    total: a.amount !== undefined ? Number(a.amount) : null,
    currency: a.currency ?? 'BRL',
    notes: a.notes ?? null,
    guest: { name: fullName || null, email: a.customer?.mail ?? null, phone: a.customer?.phone ?? null },
    rooms: (a.rooms ?? []).map((r) => ({
      external_room_type_id: r.room_type_id ?? null,
      external_rate_plan_id: r.rate_plan_id ?? null,
      adults: Number(r.occupancy?.adults ?? 1) || 1,
      children: Number(r.occupancy?.children ?? 0) + Number(r.occupancy?.infants ?? 0),
      total: r.amount !== undefined ? Number(r.amount) : null,
      nightly: Object.entries(r.days ?? {}).map(([date, price]) => ({ date, price: Number(price) })),
    })),
  }
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

// ─── Adapter ──────────────────────────────────────────────────────────

export const channexAdapter: ChannelManagerAdapter = {
  id: 'channex',
  name: 'Channex',

  missingConfig(conn) {
    if (!apiKey(conn)) return 'Informe a API key do Channex em Integrações › Channel manager.'
    if (!propertyId(conn)) return 'Informe o ID da propriedade no Channex.'
    return null
  },

  async testConnection(conn) {
    const pid = propertyId(conn)
    if (!pid) return { ok: false, error: 'ID da propriedade no Channex ausente.' }
    const r = await request<{ attributes?: { title?: string } }>(conn, 'GET', `/properties/${encodeURIComponent(pid)}`)
    if (!r.ok) return { ok: false, error: r.status === 404 ? 'Propriedade não encontrada no Channex.' : r.error ?? 'Falha ao consultar o Channex.' }
    return { ok: true, detail: r.json?.data?.attributes?.title ?? 'Propriedade acessível.' }
  },

  async listRoomTypes(conn) {
    const pid = propertyId(conn)
    if (!pid) return { ok: false, error: 'ID da propriedade no Channex ausente.' }
    const q = `?filter[property_id]=${encodeURIComponent(pid)}&pagination[limit]=100`
    const [rts, rps] = await Promise.all([
      request<Array<{ id: string; attributes?: { title?: string; occ_adults?: number } }>>(conn, 'GET', `/room_types${q}`),
      request<Array<{ id: string; attributes?: { title?: string; room_type_id?: string }; relationships?: { room_type?: { data?: { id?: string } } } }>>(conn, 'GET', `/rate_plans${q}`),
    ])
    if (!rts.ok) return { ok: false, error: rts.error }
    const plans = rps.ok ? rps.json?.data ?? [] : []
    const roomTypes: ExternalRoomType[] = (rts.json?.data ?? []).map((rt) => ({
      id: rt.id,
      name: rt.attributes?.title ?? rt.id,
      capacity: rt.attributes?.occ_adults,
      ratePlans: plans
        .filter((p) => (p.attributes?.room_type_id ?? p.relationships?.room_type?.data?.id) === rt.id)
        .map((p) => ({ id: p.id, name: p.attributes?.title ?? p.id })),
    }))
    return { ok: true, roomTypes }
  },

  async pushAri(conn, rows: AriRow[]): Promise<AriPushResult> {
    const pid = propertyId(conn)
    if (!pid) return { ok: false, accepted: 0, rejected: 0, error: 'ID da propriedade no Channex ausente.' }
    if (rows.length === 0) return { ok: true, accepted: 0, rejected: 0 }

    // Disponibilidade é por tipo de quarto (uma linha por tipo × noite).
    const seen = new Set<string>()
    const avail = compress(rows.flatMap((r) => {
      const k = `${r.external_room_type_id}|${r.date}`
      if (seen.has(k)) return []
      seen.add(k)
      return [{ key: r.external_room_type_id, date: r.date, value: { availability: Math.max(0, r.availability) } }]
    })).map((g) => ({ property_id: pid, room_type_id: g.key, date_from: g.date_from, date_to: g.date_to, ...g.value }))

    // Preço e restrições são por plano tarifário.
    const restr = compress(rows.filter((r) => r.external_rate_plan_id).map((r) => ({
      key: r.external_rate_plan_id as string,
      date: r.date,
      value: {
        ...(r.rate && r.rate > 0 ? { rate: r.rate.toFixed(2) } : {}),
        stop_sell: r.stop_sell || !(r.rate && r.rate > 0),
        closed_to_arrival: r.closed_to_arrival,
        closed_to_departure: r.closed_to_departure,
        min_stay_arrival: Math.max(1, r.min_stay || 1),
        max_stay: r.max_stay ?? 0,
      } as Record<string, unknown>,
    }))).map((g) => ({ property_id: pid, rate_plan_id: g.key, date_from: g.date_from, date_to: g.date_to, ...g.value }))

    const a = await postValues(conn, '/availability', avail)
    if (!a.ok) return { ok: false, accepted: 0, rejected: 0, error: a.error }
    const b = restr.length > 0 ? await postValues(conn, '/restrictions', restr) : { ok: true, warnings: 0, messages: [] as string[] }
    if (!b.ok) return { ok: false, accepted: avail.length, rejected: 0, error: (b as { error?: string }).error }
    const rejected = a.warnings + b.warnings
    return {
      ok: true,
      accepted: avail.length + restr.length - rejected,
      rejected,
      warnings: [...a.messages, ...b.messages],
    }
  },

  async fetchBookings(conn): Promise<FetchBookingsResult> {
    const pid = propertyId(conn)
    if (!pid) return { ok: false, bookings: [], error: 'ID da propriedade no Channex ausente.' }
    const r = await request<Array<{ id?: string; attributes?: RevisionAttributes }>>(
      conn, 'GET', `/booking_revisions/feed?filter[property_id]=${encodeURIComponent(pid)}&order[inserted_at]=asc`,
    )
    if (!r.ok) return { ok: false, bookings: [], error: r.error }
    const bookings = (r.json?.data ?? [])
      .map(normalizeChannexRevision)
      .filter((b): b is NormalizedBooking => b !== null)
    return { ok: true, bookings }
  },

  async ackBooking(conn, revisionId) {
    const r = await request<unknown>(conn, 'POST', `/booking_revisions/${encodeURIComponent(revisionId)}/ack`)
    return r.ok
  },

  async parseWebhook({ rawBody }): Promise<WebhookParse> {
    let body: { event?: string; property_id?: string; payload?: { property_id?: string; booking_id?: string; revision_id?: string } }
    try {
      body = JSON.parse(rawBody)
    } catch {
      return { ok: false, status: 400, error: 'invalid_json' }
    }
    const pid = body.property_id ?? body.payload?.property_id ?? null
    if (!pid) return { ok: false, status: 400, error: 'missing_property_id' }
    const isBooking = typeof body.event === 'string' && body.event.startsWith('booking')
    return { ok: true, otaPropertyId: pid, bookings: [], pull: isBooking || body.event === 'non_acked_booking' }
  },

  verifyWebhook(conn, { headers }) {
    const expected = conn.secrets.webhook_token || process.env.CHANNEX_WEBHOOK_TOKEN || ''
    const got = headers.get('x-mobius-webhook-token') ?? ''
    if (!expected) return process.env.NODE_ENV === 'development' && !process.env.VERCEL_ENV
    return got.length > 0 && safeEqual(got, expected)
  },
}
