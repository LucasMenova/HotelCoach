// POST /api/sql/run — executes a SELECT query via admin_run_query RPC.
//
// A segurança fica no banco (migration 115): a consulta roda como o papel
// mh_sql_console (sem segredos, sem auth/vault), em transação somente-leitura,
// até 1000 linhas, e cada execução é auditada em sec_admin_sql_audit pelo
// próprio banco. A RPC exige profiles.is_admin + app_metadata.admin_access.
// Esta rota só repete o gate do admin e repassa IP/user-agent para a auditoria.

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@/lib/supabase-server'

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

  // Call the RPC with the admin's session so auth.uid() and the JWT claims resolve
  const { data, error } = await supabase.rpc('admin_run_query', {
    p_sql: sql,
    p_limit_rows: limit,
    p_client_ip: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
    p_user_agent: request.headers.get('user-agent'),
  })

  const elapsed = Date.now() - started

  if (error) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
  }
  // Erro da consulta volta como objeto (para a auditoria no banco persistir).
  if (data && !Array.isArray(data) && typeof data === 'object' && 'error' in data) {
    const e = data as { error: string; code?: string; hint?: string | null }
    return NextResponse.json(
      { error: e.error, code: e.code, hint: e.hint ?? undefined },
      { status: e.code === '42501' && e.error === 'admin role required' ? 403 : 400 },
    )
  }

  return NextResponse.json({
    rows: Array.isArray(data) ? data : [],
    rowCount: Array.isArray(data) ? data.length : 0,
    elapsedMs: elapsed,
  })
}
