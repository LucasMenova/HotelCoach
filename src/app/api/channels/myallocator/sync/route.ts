/**
 * POST /api/channels/myallocator/sync
 *
 * Push imediato de ARI de uma conexão MyAllocator. Mantida por
 * compatibilidade com o MyAllocatorPanel; usa o mesmo motor de
 * sincronização (adapter + channel_ari_snapshot) de /api/channels/sync.
 *
 * Body: { connection_id, days? } (padrão 365 dias)
 */
import { NextRequest, NextResponse } from 'next/server'
import { connectionProperty, requirePropertyRole } from '@/lib/integrations/channels/session.server'
import { loadConnection } from '@/lib/integrations/channels'
import { pushAri } from '@/lib/integrations/channels/sync.server'

export const dynamic = 'force-dynamic'

function ymdPlus(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export async function POST(request: NextRequest) {
  let body: { connection_id?: string; days?: number } = {}
  try { body = await request.json() } catch { /* corpo vazio */ }
  if (!body.connection_id) return NextResponse.json({ ok: false, error: 'missing_connection_id' }, { status: 400 })

  const c = await connectionProperty(body.connection_id)
  if (!c || c.vendor !== 'myallocator') return NextResponse.json({ ok: false, error: 'connection_not_found' }, { status: 404 })
  const gate = await requirePropertyRole(c.propertyId, ['owner', 'manager', 'staff'])
  if ('response' in gate) return gate.response

  const conn = await loadConnection(body.connection_id)
  if (!conn) return NextResponse.json({ ok: false, error: 'connection_not_found' }, { status: 404 })

  const days = Math.max(1, Math.min(body.days ?? 365, 500))
  const out = await pushAri(conn, { to: ymdPlus(days), kind: 'ari_manual' })
  if (!out.ok) {
    return NextResponse.json({ ok: false, error: out.error, not_configured: !!out.notConfigured }, { status: out.notConfigured ? 409 : 502 })
  }
  return NextResponse.json({
    ok: true, rows_pushed: out.rows, accepted: out.accepted, rejected: out.rejected, duration_ms: out.durationMs,
  })
}
