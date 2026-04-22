// POST /api/impersonate/end — terminate the currently-active
// impersonation. Idempotent: clearing the cookie is safe even if the
// RPC call fails or the DB row was already revoked.

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@/lib/supabase-server'
import { IMPERSONATION_COOKIE_NAME, getImpersonation } from '@/lib/impersonation'

export async function POST(_request: NextRequest) {
  const supabase = createServerClient()
  const { data: auth } = await supabase.auth.getUser()
  const isAdmin = Boolean(auth.user?.app_metadata?.admin_access === true)
  if (!auth.user || !isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const current = getImpersonation()
  if (!current) {
    // Already not impersonating — treat as success so UI can always call
    // this on mount without fear of double-posting.
    const res = NextResponse.json({ ok: true, alreadyEnded: true })
    res.cookies.delete(IMPERSONATION_COOKIE_NAME)
    return res
  }

  const { error: rpcErr, data: rpcData } = await supabase.rpc('admin_impersonate_end', {
    p_session_id: current.sessionId,
  })

  const response = NextResponse.json({
    ok: !rpcErr,
    result: rpcData ?? null,
    error: rpcErr?.message ?? null,
  })
  response.cookies.delete(IMPERSONATION_COOKIE_NAME)
  return response
}
