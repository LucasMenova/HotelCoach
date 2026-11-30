/**
 * GET /api/cron/myallocator-sync
 *
 * Cron endpoint chamado pela Vercel Cron a cada 10 minutos. Faz push de
 * ARI pra TODAS as channel_connections ativas com vendor=myallocator.
 *
 * Auth: header `Authorization: Bearer <CRON_SECRET>` validado contra
 * env CRON_SECRET. Vercel Cron já manda esse header automaticamente
 * pra cada job se você setar a env CRON_SECRET no projeto.
 *
 * Concorrência: connections são processadas em paralelo (Promise.all),
 * cada uma com seu próprio batching de 1000 linhas.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { ariUpdate, type ARIRow } from '@/lib/integrations/myallocator'

// Sem isto, quando CRON_SECRET não está setado o handler não lê headers,
// o Next o trata como estático, executa no build e serve a resposta em
// cache — o sync nunca rodaria de verdade.
export const dynamic = 'force-dynamic'

const CRON_SECRET = process.env.CRON_SECRET

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function syncOne(
  svc: ReturnType<typeof getServiceClient>,
  conn: { id: string; property_id: string; credentials: { pin: string; ota_property_id: string } },
  days = 90,
): Promise<{ ok: boolean; accepted?: number; error?: string }> {
  const start = Date.now()
  const today = new Date(); today.setHours(0,0,0,0)
  const endDate = new Date(today); endDate.setDate(today.getDate() + days)

  const { data: mappings } = await svc
    .from('channel_mappings')
    .select('domus_room_type_id, external_room_type_id, external_rate_plan_id, active')
    .eq('connection_id', conn.id)
    .eq('active', true)

  if (!mappings?.length) {
    await svc.rpc('channel_log_sync', {
      p_connection_id: conn.id, p_direction: 'push', p_kind: 'ari_update_cron',
      p_status: 'error', p_duration_ms: Date.now() - start,
      p_error_message: 'no_mappings',
    })
    return { ok: false, error: 'no_mappings' }
  }

  const { data: avail, error: availErr } = await svc.rpc('public_availability', {
    p_property_id: conn.property_id,
    p_date_start: ymd(today),
    p_date_end: ymd(endDate),
  })
  if (availErr || !avail?.ok) {
    await svc.rpc('channel_log_sync', {
      p_connection_id: conn.id, p_direction: 'push', p_kind: 'ari_update_cron',
      p_status: 'error', p_duration_ms: Date.now() - start,
      p_error_message: availErr?.message || 'availability_failed',
    })
    return { ok: false, error: 'availability_failed' }
  }

  const mapByType = new Map(mappings.map(m => [m.domus_room_type_id, m]))
  const ariRows: ARIRow[] = []
  const availRows: Array<{
    date: string; room_type_id: string; total_rooms: number;
    available: number; min_price: number; stop_sell: boolean
  }> = avail.availability ?? []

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
    p_kind: 'ari_update_cron',
    p_status: status,
    p_request_summary: { rows: ariRows.length, days, mappings: mappings.length },
    p_response_summary: { accepted: totalAccepted, rejected: totalRejected },
    p_duration_ms: Date.now() - start,
    p_error_message: lastError ?? null,
  })

  return { ok: !lastError, accepted: totalAccepted, error: lastError }
}

export async function GET(request: NextRequest) {
  if (CRON_SECRET) {
    const auth = request.headers.get('authorization')
    if (auth !== `Bearer ${CRON_SECRET}`) {
      return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
    }
  }

  const svc = getServiceClient()
  const { data: connections } = await svc
    .from('channel_connections')
    .select('id, property_id, credentials, vendor, status')
    .eq('vendor', 'myallocator')
    .eq('status', 'connected')

  if (!connections?.length) {
    return NextResponse.json({ ok: true, processed: 0, message: 'no_active_connections' })
  }

  const results = await Promise.all(
    connections.map(c => syncOne(svc, c)),
  )

  const ok = results.filter(r => r.ok).length
  const failed = results.length - ok
  return NextResponse.json({
    ok: true,
    processed: results.length,
    succeeded: ok,
    failed,
  })
}
