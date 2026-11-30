/**
 * POST /api/channels/myallocator/rooms-list
 *
 * Retorna a lista de RoomTypes que o hotel tem cadastrado no MyAllocator.
 * Usado pra UI de mapping (Mobius Hotel room_type ↔ external room_type).
 *
 * Body: { connection_id }
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { requirePropertyRole } from '@/lib/integrations/channels/session.server'
import { listRoomTypes } from '@/lib/integrations/myallocator'

type Body = { connection_id?: string }

export async function POST(request: NextRequest) {
  let body: Body = {}
  try { body = await request.json() } catch {}
  if (!body.connection_id) {
    return NextResponse.json({ ok: false, error: 'missing_connection_id' }, { status: 400 })
  }


  const svc = getServiceClient()
  const { data: conn } = await svc
    .from('channel_connections')
    .select('id, property_id, credentials, vendor')
    .eq('id', body.connection_id)
    .maybeSingle()
  if (!conn || conn.vendor !== 'myallocator') {
    return NextResponse.json({ ok: false, error: 'connection_not_found' }, { status: 404 })
  }

  const gate = await requirePropertyRole(conn.property_id, ['owner', 'manager'])
  if ('response' in gate) return gate.response

  const start = Date.now()
  const result = await listRoomTypes({
    pin: conn.credentials.pin,
    ota_property_id: conn.credentials.ota_property_id,
  })

  await svc.rpc('channel_log_sync', {
    p_connection_id: conn.id,
    p_direction: 'auth',
    p_kind: 'rooms_list',
    p_status: result.ok ? 'ok' : 'error',
    p_request_summary: null,
    p_response_summary: { count: result.room_types?.length ?? 0 },
    p_duration_ms: Date.now() - start,
    p_error_message: result.ok ? null : result.error ?? null,
  })

  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 502 })
  }
  return NextResponse.json({ ok: true, room_types: result.room_types })
}
