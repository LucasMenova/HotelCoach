/**
 * POST /api/channels/myallocator/webhook
 *
 * Recebe Booking Notifications do MyAllocator: reserva nova, modificada
 * ou cancelada. Cria/atualiza reservation + reservation_item + folio
 * no Domus, evita overbooking, emite events.
 *
 * Validação:
 *   - HMAC (header X-Signature) confere com MYALLOCATOR_VENDOR_PASSWORD
 *   - Idempotência por ota_booking_id (UNIQUE em external_ref)
 *
 * Payload esperado (estilizado do MyAllocator):
 *   {
 *     ota_booking_id, ota_property_id, ota_room_id,
 *     channel: "Booking.com" | "Airbnb" | ...,
 *     check_in, check_out, adults, children,
 *     guest_name, guest_email, guest_phone,
 *     total, currency, status: 'new' | 'modified' | 'cancelled'
 *   }
 *
 * Mock mode: se VENDOR_PASSWORD ausente, aceita sem validar HMAC (só pra
 * desenvolvimento). Em produção, MYALLOCATOR_VENDOR_PASSWORD obrigatório.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { getServiceClient } from '@/lib/supabase'
import { isMockMode } from '@/lib/integrations/myallocator'

const VENDOR_PASSWORD = process.env.MYALLOCATOR_VENDOR_PASSWORD

type Payload = {
  ota_booking_id?: string
  ota_property_id?: string
  ota_room_id?: string
  channel?: string
  check_in?: string
  check_out?: string
  adults?: number
  children?: number
  guest_name?: string
  guest_email?: string
  guest_phone?: string
  total?: number
  currency?: string
  status?: 'new' | 'modified' | 'cancelled'
}

function verifySignature(rawBody: string, signature: string | null): boolean {
  if (!VENDOR_PASSWORD) return isMockMode() // sem vendor password, aceita só em mock
  if (!signature) return false
  const computed = createHmac('sha256', VENDOR_PASSWORD).update(rawBody).digest('hex')
  try {
    return timingSafeEqual(Buffer.from(computed), Buffer.from(signature))
  } catch {
    return false
  }
}

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const rawBody = await request.text()
  const signature = request.headers.get('x-signature')

  if (!verifySignature(rawBody, signature)) {
    return NextResponse.json({ ok: false, error: 'invalid_signature' }, { status: 401 })
  }

  let payload: Payload
  try { payload = JSON.parse(rawBody) }
  catch { return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 }) }

  if (!payload.ota_booking_id || !payload.ota_property_id || !payload.ota_room_id) {
    return NextResponse.json({ ok: false, error: 'missing_required_fields' }, { status: 400 })
  }

  const svc = getServiceClient()
  const start = Date.now()

  // 1. Resolve connection via ota_property_id
  const { data: conn } = await svc
    .from('channel_connections')
    .select('id, property_id, credentials')
    .eq('vendor', 'myallocator')
    .filter('credentials->>ota_property_id', 'eq', payload.ota_property_id)
    .maybeSingle()

  if (!conn) {
    return NextResponse.json({ ok: false, error: 'unknown_property' }, { status: 404 })
  }

  // 2. Resolve domus_room_type via mapping
  const { data: mapping } = await svc
    .from('channel_mappings')
    .select('domus_room_type_id')
    .eq('connection_id', conn.id)
    .eq('external_room_type_id', payload.ota_room_id)
    .maybeSingle()

  if (!mapping) {
    await svc.rpc('channel_log_sync', {
      p_connection_id: conn.id,
      p_direction: 'pull',
      p_kind: 'booking_received',
      p_status: 'error',
      p_request_summary: { ota_booking_id: payload.ota_booking_id, ota_room_id: payload.ota_room_id },
      p_duration_ms: Date.now() - start,
      p_error_message: 'no_mapping_for_room_type',
    })
    return NextResponse.json({ ok: false, error: 'no_mapping' }, { status: 422 })
  }

  // 3. Cria/atualiza reserva via RPC import_external_reservation (Sprint 3B #3)
  const { data: result, error } = await svc.rpc('import_external_reservation', {
    p_property_id: conn.property_id,
    p_channel: payload.channel ?? 'myallocator',
    p_external_ref: payload.ota_booking_id!,
    p_guest_name: payload.guest_name ?? '(sem nome)',
    p_guest_email: payload.guest_email ?? null,
    p_guest_phone: payload.guest_phone ?? null,
    p_check_in_date: payload.check_in!,
    p_check_out_date: payload.check_out!,
    p_adults: payload.adults ?? 1,
    p_children: payload.children ?? 0,
    p_total_amount: payload.total ?? 0,
    p_room_type_code: null,  // resolveremos por id direto
  })

  await svc.rpc('channel_log_sync', {
    p_connection_id: conn.id,
    p_direction: 'pull',
    p_kind: 'booking_' + (payload.status ?? 'new'),
    p_status: error || !result?.ok ? 'error' : 'ok',
    p_request_summary: {
      ota_booking_id: payload.ota_booking_id,
      channel: payload.channel,
      check_in: payload.check_in,
      check_out: payload.check_out,
      total: payload.total,
    },
    p_response_summary: result,
    p_duration_ms: Date.now() - start,
    p_error_message: error?.message || (result?.ok ? null : (result?.error ?? null)),
  })

  if (error || !result?.ok) {
    return NextResponse.json(
      { ok: false, error: error?.message || result?.error },
      { status: 500 },
    )
  }

  return NextResponse.json({ ok: true, reservation_id: result.reservation_id })
}
