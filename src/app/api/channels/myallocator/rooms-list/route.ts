/**
 * POST /api/channels/myallocator/rooms-list
 *
 * Retorna a lista de RoomTypes que o hotel tem cadastrado no MyAllocator.
 * Usado pra UI de mapping (Domus room_type ↔ external room_type).
 *
 * Body: { connection_id }
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'
import { listRoomTypes } from '@/lib/integrations/myallocator'

type Body = { connection_id?: string }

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

  const svc = getServiceClient()
  const { data: conn } = await svc
    .from('channel_connections')
    .select('id, property_id, credentials, vendor')
    .eq('id', body.connection_id)
    .maybeSingle()
  if (!conn || conn.vendor !== 'myallocator') {
    return NextResponse.json({ ok: false, error: 'connection_not_found' }, { status: 404 })
  }

  // Membership check
  const { data: mem } = await svc
    .from('property_memberships')
    .select('property_id')
    .eq('auth_user_id', user.id)
    .eq('property_id', conn.property_id)
    .maybeSingle()
  if (!mem) return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })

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
