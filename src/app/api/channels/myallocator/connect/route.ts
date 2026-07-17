/**
 * POST /api/channels/myallocator/connect
 *
 * Cria/atualiza uma channel_connection pra (property × MyAllocator).
 * Valida credenciais antes de salvar.
 *
 * Body:
 *   { property_id, pin, ota_property_id, display_name? }
 *
 * Auth: cookie Supabase. property_id deve estar nas memberships do user.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'
import { vendorAuthenticate, isMockMode } from '@/lib/integrations/myallocator'

type Body = {
  property_id?: string
  pin?: string
  ota_property_id?: string
  display_name?: string
}

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  let body: Body = {}
  try { body = await request.json() } catch {}

  if (!body.property_id || !body.pin || !body.ota_property_id) {
    return NextResponse.json(
      { ok: false, error: 'missing_required_fields', required: ['property_id', 'pin', 'ota_property_id'] },
      { status: 400 },
    )
  }

  // Auth check via cookie
  const cookieStore = cookies()
  const auth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })

  // Confirma que user é membro da property
  const svc = getServiceClient()
  const { data: mem } = await svc
    .from('property_memberships')
    .select('property_id')
    .eq('auth_user_id', user.id)
    .eq('property_id', body.property_id)
    .maybeSingle()
  if (!mem) return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })

  // Valida creds com MyAllocator (skip se mock mode mas registra)
  const start = Date.now()
  const validation = await vendorAuthenticate({
    pin: body.pin,
    ota_property_id: body.ota_property_id,
  })

  if (!validation.ok && !isMockMode()) {
    return NextResponse.json(
      { ok: false, error: 'invalid_credentials', detail: validation.error },
      { status: 400 },
    )
  }

  // Upsert connection
  const { data: conn, error } = await svc
    .from('channel_connections')
    .upsert(
      {
        property_id: body.property_id,
        vendor: 'myallocator',
        display_name: body.display_name ?? validation.property_name ?? 'MyAllocator',
        credentials: { pin: body.pin, ota_property_id: body.ota_property_id },
        status: isMockMode() ? 'pending' : 'connected',
        last_sync_at: null,
        last_error: isMockMode() ? 'Vendor credentials not configured on Domus side (mock mode)' : null,
        last_error_at: isMockMode() ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'property_id,vendor' },
    )
    .select('id')
    .single()

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  }

  // Log
  await svc.rpc('channel_log_sync', {
    p_connection_id: conn.id,
    p_direction: 'auth',
    p_kind: 'connect',
    p_status: validation.ok ? 'ok' : 'error',
    p_request_summary: { property_id: body.property_id, ota_property_id: body.ota_property_id },
    p_response_summary: { property_name: validation.property_name },
    p_duration_ms: Date.now() - start,
    p_error_message: validation.ok ? null : validation.error,
  })

  return NextResponse.json({
    ok: true,
    connection_id: conn.id,
    mock_mode: isMockMode(),
    property_name: validation.property_name,
  })
}
