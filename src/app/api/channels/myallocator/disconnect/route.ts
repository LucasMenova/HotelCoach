/**
 * POST /api/channels/myallocator/disconnect
 *
 * Desconecta channel_connection. Não deleta reservas já recebidas.
 * Body: { connection_id }
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'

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
    .select('id, property_id')
    .eq('id', body.connection_id)
    .maybeSingle()
  if (!conn) return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 })

  const { data: mem } = await svc
    .from('property_memberships')
    .select('property_id')
    .eq('auth_user_id', user.id)
    .eq('property_id', conn.property_id)
    .maybeSingle()
  if (!mem) return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })

  await svc
    .from('channel_connections')
    .update({ status: 'disconnected', updated_at: new Date().toISOString() })
    .eq('id', body.connection_id)

  return NextResponse.json({ ok: true })
}
