/**
 * POST /api/channels/rooms
 *
 * Catálogo de quartos e planos no channel manager (para o mapeamento).
 * Body: { connection_id }
 */
import { NextRequest, NextResponse } from 'next/server'
import { connectionProperty, requirePropertyRole } from '@/lib/integrations/channels/session.server'
import { getChannelAdapter, loadConnection, logSync } from '@/lib/integrations/channels'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  let body: { connection_id?: string } = {}
  try { body = await request.json() } catch { /* corpo vazio */ }
  if (!body.connection_id) return NextResponse.json({ ok: false, error: 'missing_connection_id' }, { status: 400 })

  const c = await connectionProperty(body.connection_id)
  if (!c) return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 })
  const gate = await requirePropertyRole(c.propertyId, ['owner', 'manager'])
  if ('response' in gate) return gate.response

  const conn = await loadConnection(body.connection_id)
  const adapter = conn ? getChannelAdapter(conn.vendor) : null
  if (!conn || !adapter) return NextResponse.json({ ok: false, error: 'not_a_channel_manager' }, { status: 400 })

  const missing = adapter.missingConfig(conn)
  if (missing) return NextResponse.json({ ok: false, error: 'not_configured', message: missing }, { status: 409 })

  const started = Date.now()
  const r = await adapter.listRoomTypes(conn)
  await logSync(conn.id, {
    direction: 'auth', kind: 'rooms_list', status: r.ok ? 'ok' : 'error',
    response: { room_types: r.roomTypes?.length ?? 0 }, durationMs: Date.now() - started, error: r.error ?? null,
  })
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 502 })
  return NextResponse.json({ ok: true, room_types: r.roomTypes })
}
