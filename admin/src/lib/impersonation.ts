// Impersonation state — stored as an HttpOnly cookie `cc-imp`. Server
// components read it via getImpersonation(); the API routes in
// /api/impersonate/{start,end} are the only places that write.
//
// Because the admin app (at port 3001 / admin.casa-coach.com) uses its
// own Supabase session, impersonation here does NOT swap the auth
// cookie. It records the session in `impersonation_sessions`, emits an
// audit event, and overlays a visual "vendo como X" banner on every
// shell page. Admin reads / UI is otherwise unchanged.
//
// Full session-swap into the main app lives in a later phase — once
// the main Mobius Hotel app is wired to real Supabase Auth (today it
// still uses a mock AuthContext). See docs/plans/admin-dashboard.md.

import { cookies } from 'next/headers'

const COOKIE_NAME = 'cc-imp'

export type Impersonation = {
  sessionId: string
  targetProfileId: string
  targetName: string
  targetRole: string | null
  startedAt: string
  expiresAt: string
  correlationId: string
}

export function getImpersonation(): Impersonation | null {
  const raw = cookies().get(COOKIE_NAME)?.value
  if (!raw) return null
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as Impersonation
    // Hard expiry guard — cookie's maxAge should already have removed
    // it, but double-check against the payload so a clock-skew edge
    // case doesn't linger.
    if (Date.parse(parsed.expiresAt) < Date.now()) return null
    return parsed
  } catch {
    return null
  }
}

// Called from API routes; they hold the response object and set cookies
// via NextResponse. This helper only exists for documentation / shape.
export function impersonationCookieOptions(expiresAt: string) {
  return {
    name: COOKIE_NAME,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: new Date(expiresAt),
  }
}

export const IMPERSONATION_COOKIE_NAME = COOKIE_NAME
