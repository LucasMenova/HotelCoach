// POST /api/sql/run — executes a SELECT query via admin_run_query RPC.
//
// Safety is enforced at the DB layer (SECURITY DEFINER function with
// keyword blacklist + SELECT-only wrapping + 5s timeout + row cap).
// This route just adds the admin auth gate + audit logging.

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient, createServiceClient } from '@/lib/supabase-server'

type Body = {
  sql?: string
  limit?: number
}

export async function POST(request: NextRequest) {
  const supabase = createServerClient()
  const { data: auth } = await supabase.auth.getUser()
  const isAdmin = Boolean(auth.user?.app_metadata?.admin_access === true)
  if (!auth.user || !isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: Body = {}
  try {
    body = (await request.json()) as Body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const sql = body.sql?.trim()
  if (!sql) {
    return NextResponse.json({ error: 'sql is required' }, { status: 400 })
  }
  const limit = Math.min(Math.max(Number(body.limit ?? 100) || 100, 1), 1000)

  const started = Date.now()

  // Call the RPC with the admin's session so auth.uid() resolves
  const { data, error } = await supabase.rpc('admin_run_query', {
    p_sql: sql,
    p_limit_rows: limit,
  })

  const elapsed = Date.now() - started

  // Audit: log every SQL execution to event_log (service role bypasses RLS)
  try {
    const svc = createServiceClient()
    await svc.from('event_log').insert({
      event_type: error ? 'sql.failed' : 'sql.executed',
      source_service: 'admin',
      actor_id: auth.user.id,
      actor_role: 'admin',
      entity_type: 'sql_query',
      payload: {
        sql: sql.slice(0, 2000),
        limit,
        elapsed_ms: elapsed,
        rows: Array.isArray(data) ? data.length : 0,
        error_message: error?.message ?? null,
      },
      ip: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
      user_agent: request.headers.get('user-agent'),
    })
  } catch {
    // Log failure shouldn't break the response
  }

  if (error) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: 400 },
    )
  }

  return NextResponse.json({
    rows: Array.isArray(data) ? data : [],
    rowCount: Array.isArray(data) ? data.length : 0,
    elapsedMs: elapsed,
  })
}
