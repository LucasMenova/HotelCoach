/**
 * Sincronização real com o channel manager: push de ARI, reconciliação de
 * reservas, fila (channel_sync_requests) e webhooks.
 *
 * Substitui o par performSync/syncOne duplicado nas rotas do MyAllocator e o
 * sync falso de channel_sync_now (078/080). Tudo roda com service role.
 */
import 'server-only'
import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import {
  findConnectionByOtaProperty, getChannelAdapter, loadConnection, loadManagerForProperty, logSync,
} from './index'
import type { AriRow, ChannelConnection, ChannelManagerId, NormalizedBooking } from './types'

export const FULL_WINDOW_DAYS = 365

export type SyncOutcome = {
  ok: boolean
  connectionId: string
  vendor: string
  kind: 'ari' | 'reconcile'
  notConfigured?: boolean
  rows?: number
  accepted?: number
  rejected?: number
  bookings?: number
  created?: number
  modified?: number
  cancelled?: number
  overbooked?: number
  error?: string
  durationMs: number
}

type Snapshot = { ok: boolean; error?: string; from: string; to: string; mappings: number; rows: AriRow[] }

/** Push de ARI de uma conexão (janela opcional; padrão: hoje + 365 dias). */
export async function pushAri(conn: ChannelConnection, opts?: { from?: string | null; to?: string | null; kind?: string }): Promise<SyncOutcome> {
  const started = Date.now()
  const kind = opts?.kind ?? 'ari_update'
  const adapter = getChannelAdapter(conn.vendor)
  const base = { connectionId: conn.id, vendor: conn.vendor, kind: 'ari' as const }
  if (!adapter) return { ...base, ok: false, error: 'adapter_not_found', durationMs: 0 }

  const missing = adapter.missingConfig(conn)
  if (missing) {
    await logSync(conn.id, { direction: 'push', kind, status: 'error', error: missing, durationMs: Date.now() - started })
    return { ...base, ok: false, notConfigured: true, error: missing, durationMs: Date.now() - started }
  }

  const svc = getServiceClient()
  const { data, error } = await svc.rpc('channel_ari_snapshot', {
    p_connection_id: conn.id,
    p_from: opts?.from ?? null,
    p_to: opts?.to ?? null,
  })
  const snap = data as Snapshot | null
  if (error || !snap?.ok) {
    const msg = `snapshot: ${error?.message ?? snap?.error ?? 'falhou'}`
    await logSync(conn.id, { direction: 'push', kind, status: 'error', error: msg, durationMs: Date.now() - started })
    return { ...base, ok: false, error: msg, durationMs: Date.now() - started }
  }
  if (snap.mappings === 0) {
    const msg = 'Nenhum tipo de quarto mapeado nesta conexão.'
    await logSync(conn.id, { direction: 'push', kind, status: 'error', error: msg, durationMs: Date.now() - started })
    return { ...base, ok: false, notConfigured: true, error: msg, durationMs: Date.now() - started }
  }

  const res = await adapter.pushAri(conn, snap.rows)
  const status = !res.ok ? 'error' : res.rejected > 0 ? 'partial' : 'ok'
  await logSync(conn.id, {
    direction: 'push',
    kind,
    status,
    request: {
      rows: snap.rows.length, from: snap.from, to: snap.to, mappings: snap.mappings, mode: conn.mode,
      closed_nights: snap.rows.filter((r) => r.stop_sell).length,
      kill_switch_nights: snap.rows.filter((r) => r.kill_switch).length,
    },
    response: { accepted: res.accepted, rejected: res.rejected, warnings: res.warnings?.slice(0, 3) ?? [] },
    durationMs: Date.now() - started,
    error: res.error ?? null,
  })
  return {
    ...base, ok: res.ok, rows: snap.rows.length, accepted: res.accepted, rejected: res.rejected,
    error: res.error, durationMs: Date.now() - started,
  }
}

type IngestResult = { ok: boolean; outcome?: string; reservationId?: string; overbooked?: boolean; error?: string }

/** Grava um booking normalizado (RPC exclusiva do service role). */
export async function ingestBooking(conn: ChannelConnection, booking: NormalizedBooking): Promise<IngestResult> {
  const svc = getServiceClient()
  const { data, error } = await svc.rpc('channel_ingest_booking', { p_connection_id: conn.id, p_booking: booking })
  if (error) return { ok: false, error: error.message }
  return data as IngestResult
}

/** Reconciliação: busca reservas no provedor, grava (idempotente) e confirma. */
export async function reconcile(conn: ChannelConnection, opts?: { sinceIso?: string }): Promise<SyncOutcome> {
  const started = Date.now()
  const adapter = getChannelAdapter(conn.vendor)
  const base = { connectionId: conn.id, vendor: conn.vendor, kind: 'reconcile' as const }
  if (!adapter) return { ...base, ok: false, error: 'adapter_not_found', durationMs: 0 }
  const missing = adapter.missingConfig(conn)
  if (missing) {
    await logSync(conn.id, { direction: 'pull', kind: 'reconcile', status: 'error', error: missing, durationMs: Date.now() - started })
    return { ...base, ok: false, notConfigured: true, error: missing, durationMs: Date.now() - started }
  }

  const since = opts?.sinceIso ?? new Date(Date.now() - 48 * 3600 * 1000).toISOString()
  const fetched = await adapter.fetchBookings(conn, { sinceIso: since })
  if (!fetched.ok) {
    await logSync(conn.id, { direction: 'pull', kind: 'reconcile', status: 'error', error: fetched.error ?? 'falhou', durationMs: Date.now() - started })
    return { ...base, ok: false, error: fetched.error, durationMs: Date.now() - started }
  }

  const tally = { created: 0, modified: 0, cancelled: 0, overbooked: 0, failed: 0 }
  for (const b of fetched.bookings) {
    const r = await ingestBooking(conn, b)
    if (r.ok) {
      if (r.outcome === 'created') tally.created++
      if (r.outcome === 'modified') tally.modified++
      if (r.outcome === 'cancelled') tally.cancelled++
      if (r.overbooked) tally.overbooked++
      // Só confirma ao provedor o que foi gravado (ou já estava gravado).
      if (b.revision_id && adapter.ackBooking && ['created', 'modified', 'cancelled', 'duplicate', 'ignored'].includes(r.outcome ?? '')) {
        await adapter.ackBooking(conn, b.revision_id)
      }
    } else {
      tally.failed++
    }
  }

  await logSync(conn.id, {
    direction: 'pull',
    kind: 'reconcile',
    status: tally.failed > 0 ? 'partial' : 'ok',
    request: { since, mode: conn.mode },
    response: { bookings: fetched.bookings.length, ...tally },
    durationMs: Date.now() - started,
  })
  return {
    ...base, ok: tally.failed === 0, bookings: fetched.bookings.length,
    created: tally.created, modified: tally.modified, cancelled: tally.cancelled, overbooked: tally.overbooked,
    durationMs: Date.now() - started,
  }
}

type QueueRow = {
  id: number
  connection_id: string
  property_id: string
  kind: 'ari' | 'reconcile'
  date_from: string | null
  date_to: string | null
  source: string
}

/** Processa a fila: um push por conexão com a união das janelas pedidas. */
export async function processQueue(opts?: { propertyId?: string; limit?: number }): Promise<SyncOutcome[]> {
  const svc = getServiceClient()
  const { data, error } = await svc.rpc('channel_queue_claim', {
    p_limit: opts?.limit ?? 50,
    p_property_id: opts?.propertyId ?? null,
  })
  if (error) throw new Error(`channel_queue_claim: ${error.message}`)
  const rows = (data ?? []) as QueueRow[]
  if (rows.length === 0) return []

  const groups = new Map<string, QueueRow[]>()
  for (const r of rows) {
    const k = `${r.connection_id}|${r.kind}`
    groups.set(k, [...(groups.get(k) ?? []), r])
  }

  const outcomes: SyncOutcome[] = []
  for (const [, reqs] of Array.from(groups)) {
    const conn = await loadConnection(reqs[0].connection_id)
    let out: SyncOutcome
    if (!conn) {
      out = { ok: false, connectionId: reqs[0].connection_id, vendor: '?', kind: reqs[0].kind, error: 'connection_not_found', durationMs: 0 }
    } else if (reqs[0].kind === 'reconcile') {
      out = await reconcile(conn)
    } else {
      const full = reqs.some((r) => !r.date_from || !r.date_to)
      const from = full ? null : reqs.map((r) => r.date_from as string).sort()[0]
      const to = full ? null : reqs.map((r) => r.date_to as string).sort().reverse()[0]
      const kind = reqs.some((r) => r.source === 'kill_switch') ? 'ari_kill_switch' : 'ari_update'
      out = await pushAri(conn, { from, to, kind })
    }
    for (const r of reqs) {
      await svc.rpc('channel_queue_finish', {
        p_request_id: r.id,
        p_status: out.ok ? 'done' : out.notConfigured ? 'skipped' : 'error',
        p_error: out.error ?? null,
        p_result: { rows: out.rows ?? null, accepted: out.accepted ?? null, rejected: out.rejected ?? null, bookings: out.bookings ?? null },
      })
    }
    outcomes.push(out)
  }
  return outcomes
}

/**
 * Botão "Sincronizar" da UI: resolve o channel manager da conexão (ou da
 * propriedade) e executa já. `null` = nenhum channel manager configurado.
 */
export async function syncNow(
  target: { connectionId?: string; propertyId?: string },
  kind: 'ari' | 'reconcile' | 'full',
): Promise<{ manager: ChannelConnection | null; outcomes: SyncOutcome[] }> {
  let manager: ChannelConnection | null = null
  if (target.connectionId) {
    manager = await loadConnection(target.connectionId)
    if (!manager) {
      const svc = getServiceClient()
      const { data } = await svc.from('channel_connections').select('property_id').eq('id', target.connectionId).maybeSingle()
      if (data?.property_id) manager = await loadManagerForProperty(data.property_id)
    }
  } else if (target.propertyId) {
    manager = await loadManagerForProperty(target.propertyId)
  }
  if (!manager) return { manager: null, outcomes: [] }

  const outcomes: SyncOutcome[] = []
  // Pedidos já na fila desta propriedade (ex.: kill switch) vão junto.
  outcomes.push(...(await processQueue({ propertyId: manager.propertyId })))
  if (kind === 'ari' || kind === 'full') {
    if (!outcomes.some((o) => o.kind === 'ari' && o.connectionId === manager?.id)) outcomes.push(await pushAri(manager, { kind: 'ari_manual' }))
  }
  if (kind === 'reconcile' || kind === 'full') outcomes.push(await reconcile(manager))
  return { manager, outcomes }
}

/** Handler genérico de webhook por provedor (rotas /api/channels/<provedor>/webhook). */
export async function handleChannelWebhook(vendor: ChannelManagerId, request: Request): Promise<NextResponse> {
  const adapter = getChannelAdapter(vendor)
  if (!adapter) return NextResponse.json({ ok: false, error: 'unknown_provider' }, { status: 404 })

  const rawBody = await request.text()
  const parsed = await adapter.parseWebhook({ rawBody, headers: request.headers })
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: parsed.status })
  if (!parsed.otaPropertyId) return NextResponse.json({ ok: false, error: 'missing_property' }, { status: 400 })

  const conn = await findConnectionByOtaProperty(vendor, parsed.otaPropertyId)
  if (!conn) return NextResponse.json({ ok: false, error: 'unknown_property' }, { status: 404 })
  if (adapter.verifyWebhook && !adapter.verifyWebhook(conn, { rawBody, headers: request.headers })) {
    return NextResponse.json({ ok: false, error: 'invalid_signature' }, { status: 401 })
  }

  try {
    if (parsed.pull) {
      const out = await reconcile(conn)
      return NextResponse.json({
        ok: out.ok, bookings: out.bookings ?? 0, created: out.created ?? 0, modified: out.modified ?? 0,
        cancelled: out.cancelled ?? 0, overbooked: out.overbooked ?? 0, error: out.error,
      })
    }
    const results = []
    for (const b of parsed.bookings) {
      const r = await ingestBooking(conn, b)
      results.push({ outcome: r.outcome ?? null, reservation_id: r.reservationId ?? null, overbooked: !!r.overbooked, error: r.error ?? null })
    }
    const failed = results.some((r) => r.error && r.error !== 'no_mapping')
    // 5xx faz o provedor reenviar; sem mapeamento um reenvio não resolve
    // (a reconciliação recupera depois que o quarto for mapeado).
    return NextResponse.json({ ok: !failed, results }, { status: failed ? 500 : 200 })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ ok: false, error: msg }, { status: 500 })
  }
}
