/**
 * POST /api/channels/myallocator/sync
 *
 * Push imediato de ARI (Availability/Rates/Inventory) pros próximos 90 dias
 * de uma connection. Usado pelo botão "Sincronizar agora" + cron.
 *
 * Body: { connection_id, days? } (default 90 dias)
 *
 * Algoritmo:
 *   1. Lê channel_mappings da connection (room_type Domus ↔ external)
 *   2. Pra cada (mapping × próximas N datas):
 *      - Calcula availability via public_availability lógica
 *        (total_rooms - reservation_items ocupando)
 *      - Lê min price dos rate_plans ativos
 *      - Adiciona linha em ARIRow[]
 *   3. Chama ariUpdate em lote
 *   4. Log + atualiza last_sync_at
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'
import { ariUpdate, type ARIRow } from '@/lib/integrations/myallocator'

type Body = { connection_id?: string; days?: number }

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  let body: Body = {}
  try { body = await request.json() } catch {}
  if (!body.connection_id) {
    return NextResponse.json({ ok: false, error: 'missing_connection_id' }, { status: 400 })
  }

  const cookieStore = cookies()
  const auth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })

  const days = Math.max(1, Math.min(body.days ?? 90, 365))
  const svc = getServiceClient()

  const { data: conn } = await svc
    .from('channel_connections')
    .select('id, property_id, credentials, vendor, status')
    .eq('id', body.connection_id)
    .maybeSingle()
  if (!conn || conn.vendor !== 'myallocator') {
    return NextResponse.json({ ok: false, error: 'connection_not_found' }, { status: 404 })
  }

  const { data: mem } = await svc
    .from('property_memberships')
    .select('property_id')
    .eq('auth_user_id', user.id)
    .eq('property_id', conn.property_id)
    .maybeSingle()
  if (!mem) return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })

  return await performSync(svc, conn, days)
}

// Helper interno (não exportado — Next.js só permite HTTP exports na rota).
async function performSync(
  svc: ReturnType<typeof getServiceClient>,
  conn: { id: string; property_id: string; credentials: { pin: string; ota_property_id: string } },
  days: number,
) {
  const start = Date.now()
  const today = new Date(); today.setHours(0,0,0,0)
  const endDate = new Date(today); endDate.setDate(today.getDate() + days)

  // 1. Mappings da connection
  const { data: mappings } = await svc
    .from('channel_mappings')
    .select('domus_room_type_id, external_room_type_id, external_rate_plan_id, active')
    .eq('connection_id', conn.id)
    .eq('active', true)

  if (!mappings?.length) {
    await svc.rpc('channel_log_sync', {
      p_connection_id: conn.id,
      p_direction: 'push',
      p_kind: 'ari_update',
      p_status: 'error',
      p_request_summary: null,
      p_response_summary: null,
      p_duration_ms: Date.now() - start,
      p_error_message: 'no_mappings_configured',
    })
    return NextResponse.json({ ok: false, error: 'no_mappings_configured' }, { status: 400 })
  }

  // 2. Disponibilidade via RPC public_availability (já agrega total - ocupados)
  const { data: avail, error: availErr } = await svc.rpc('public_availability', {
    p_property_id: conn.property_id,
    p_date_start: ymd(today),
    p_date_end: ymd(endDate),
  })
  if (availErr || !avail?.ok) {
    await svc.rpc('channel_log_sync', {
      p_connection_id: conn.id,
      p_direction: 'push',
      p_kind: 'ari_update',
      p_status: 'error',
      p_duration_ms: Date.now() - start,
      p_error_message: `availability_failed: ${availErr?.message || avail?.error || 'unknown'}`,
    })
    return NextResponse.json({ ok: false, error: 'availability_failed' }, { status: 500 })
  }

  // 3. Monta ARIRow[]: pra cada mapping × cada data, gera linha
  const availRows: Array<{
    date: string; room_type_id: string; total_rooms: number;
    available: number; min_price: number; stop_sell: boolean
  }> = avail.availability ?? []

  const mapByType = new Map(mappings.map(m => [m.domus_room_type_id, m]))
  const ariRows: ARIRow[] = []

  for (const row of availRows) {
    const mapping = mapByType.get(row.room_type_id)
    if (!mapping) continue
    ariRows.push({
      domus_room_type_id: row.room_type_id,
      ota_room_id: mapping.external_room_type_id,
      ota_rate_plan_id: mapping.external_rate_plan_id ?? undefined,
      date: row.date,
      units: Math.max(0, row.available),
      price: Number(row.min_price),
      closed: !!row.stop_sell,
    })
  }

  // 4. Push em lotes de 1000 (limite seguro do MyAllocator)
  const BATCH = 1000
  let totalAccepted = 0, totalRejected = 0
  let lastError: string | undefined

  for (let i = 0; i < ariRows.length; i += BATCH) {
    const batch = ariRows.slice(i, i + BATCH)
    const r = await ariUpdate(
      { pin: conn.credentials.pin, ota_property_id: conn.credentials.ota_property_id },
      batch,
    )
    if (!r.ok) { lastError = r.error; break }
    totalAccepted += r.accepted ?? 0
    totalRejected += r.rejected ?? 0
  }

  const status = lastError ? 'error' : (totalRejected > 0 ? 'partial' : 'ok')
  await svc.rpc('channel_log_sync', {
    p_connection_id: conn.id,
    p_direction: 'push',
    p_kind: 'ari_update',
    p_status: status,
    p_request_summary: { rows: ariRows.length, days, mappings: mappings.length },
    p_response_summary: { accepted: totalAccepted, rejected: totalRejected },
    p_duration_ms: Date.now() - start,
    p_error_message: lastError ?? null,
  })

  if (lastError) {
    return NextResponse.json({ ok: false, error: lastError, accepted: totalAccepted }, { status: 502 })
  }
  return NextResponse.json({
    ok: true,
    rows_pushed: ariRows.length,
    accepted: totalAccepted,
    rejected: totalRejected,
    duration_ms: Date.now() - start,
  })
}
