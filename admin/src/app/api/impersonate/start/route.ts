// POST /api/impersonate/start — begin an impersonation session.
//
// Body: { profileId: string, reason: string, expiresMinutes?: number }
//
// Flow:
//   1. Verify caller is a Supabase-authenticated admin
//   2. Look up target auth_user_id from profile_id (server-role client)
//   3. Call admin_impersonate_start RPC → insert row + emit event
//   4. Set HttpOnly cookie `cc-imp` with session payload (read by
//      ImpersonationBanner and any page that wants to surface the
//      "you are viewing as X" context)
//
// This does NOT swap the Supabase auth token. The admin stays logged in
// as admin; the cookie is only metadata for the UI banner + audit.

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient, createServiceClient } from '@/lib/supabase-server'
import { IMPERSONATION_COOKIE_NAME } from '@/lib/impersonation'

type Body = {
  profileId?: string
  reason?: string
  expiresMinutes?: number
}

export async function POST(request: NextRequest) {
  // 1. Auth gate
  const supabase = createServerClient()
  const { data: auth } = await supabase.auth.getUser()
  const isAdmin = Boolean(auth.user?.app_metadata?.admin_access === true)
  if (!auth.user || !isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // 2. Parse body
  let body: Body = {}
  try {
    body = (await request.json()) as Body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const profileId = body.profileId?.trim()
  const reason = body.reason?.trim()
  const expiresMinutes = Math.min(
    Math.max(Number(body.expiresMinutes ?? 30) || 30, 1),
    240,
  )

  if (!profileId) {
    return NextResponse.json({ error: 'profileId is required' }, { status: 400 })
  }
  if (!reason || reason.length < 10) {
    return NextResponse.json(
      { error: 'reason must be at least 10 characters' },
      { status: 400 },
    )
  }

  // 3. Resolve target's auth_user_id (service role bypasses RLS)
  const svc = createServiceClient()
  const { data: targetProfile, error: profileErr } = await svc
    .from('profiles')
    .select('id, auth_user_id, name, role, is_admin, email')
    .eq('id', profileId)
    .maybeSingle()

  if (profileErr || !targetProfile) {
    return NextResponse.json({ error: 'Target profile not found' }, { status: 404 })
  }
  if (!targetProfile.auth_user_id) {
    return NextResponse.json(
      { error: 'Target has no auth account yet — cannot impersonate' },
      { status: 422 },
    )
  }
  if (targetProfile.is_admin) {
    return NextResponse.json(
      { error: 'Cannot impersonate another admin' },
      { status: 403 },
    )
  }

  // 4. Capture request metadata for the audit trail
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    request.headers.get('x-real-ip') ??
    null
  const userAgent = request.headers.get('user-agent') ?? null

  // 5. Start impersonation via RPC (SECURITY DEFINER handles the audit)
  //    We call it with the admin's session (supabase, not svc) so
  //    auth.uid() inside the function resolves to the real admin.
  const { data: rpcData, error: rpcErr } = await supabase.rpc('admin_impersonate_start', {
    p_target_auth_user_id: targetProfile.auth_user_id,
    p_reason: reason,
    p_ip: ip,
    p_user_agent: userAgent,
    p_expires_minutes: expiresMinutes,
  })

  if (rpcErr || !rpcData) {
    return NextResponse.json(
      { error: rpcErr?.message ?? 'Failed to start impersonation' },
      { status: 500 },
    )
  }

  const session = rpcData as {
    session_id: string
    target_profile_id: string
    target_name: string
    target_role: string | null
    started_at: string
    expires_at: string
    correlation_id: string
  }

  // 6. Serialize cookie payload
  const payload = {
    sessionId: session.session_id,
    targetProfileId: session.target_profile_id,
    targetName: session.target_name,
    targetRole: session.target_role,
    startedAt: session.started_at,
    expiresAt: session.expires_at,
    correlationId: session.correlation_id,
  }

  const response = NextResponse.json({ ok: true, impersonation: payload })
  response.cookies.set({
    name: IMPERSONATION_COOKIE_NAME,
    value: encodeURIComponent(JSON.stringify(payload)),
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: new Date(session.expires_at),
  })

  return response
}
