// GET    /api/sql/queries       — list saved queries (admin only)
// POST   /api/sql/queries       — create or update a saved query
// DELETE /api/sql/queries?id=X  — delete a saved query
//
// Backed by admin_saved_queries (table from migration 018, RLS admin-only).

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@/lib/supabase-server'

async function requireAdmin(supabase: ReturnType<typeof createServerClient>) {
  const { data: auth } = await supabase.auth.getUser()
  const isAdmin = Boolean(auth.user?.app_metadata?.admin_access === true)
  return { auth, isAdmin }
}

export async function GET(_request: NextRequest) {
  const supabase = createServerClient()
  const { auth, isAdmin } = await requireAdmin(supabase)
  if (!auth.user || !isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { data, error } = await supabase
    .from('admin_saved_queries')
    .select('id, name, description, sql, created_by, created_at, updated_at')
    .order('created_at', { ascending: false })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ queries: data ?? [] })
}

export async function POST(request: NextRequest) {
  const supabase = createServerClient()
  const { auth, isAdmin } = await requireAdmin(supabase)
  if (!auth.user || !isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: { id?: string; name?: string; description?: string; sql?: string } = {}
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const name = body.name?.trim()
  const sql = body.sql?.trim()
  if (!name || name.length < 2) {
    return NextResponse.json({ error: 'name is required (min 2 chars)' }, { status: 400 })
  }
  if (!sql || sql.length < 8) {
    return NextResponse.json({ error: 'sql is required' }, { status: 400 })
  }

  const payload = {
    name,
    description: body.description ?? null,
    sql,
    created_by: auth.user.id,
    updated_at: new Date().toISOString(),
  }

  if (body.id) {
    const { data, error } = await supabase
      .from('admin_saved_queries')
      .update(payload)
      .eq('id', body.id)
      .select()
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ query: data })
  }

  const { data, error } = await supabase
    .from('admin_saved_queries')
    .insert(payload)
    .select()
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ query: data })
}

export async function DELETE(request: NextRequest) {
  const supabase = createServerClient()
  const { auth, isAdmin } = await requireAdmin(supabase)
  if (!auth.user || !isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const id = request.nextUrl.searchParams.get('id')
  if (!id) {
    return NextResponse.json({ error: 'id query param required' }, { status: 400 })
  }
  const { error } = await supabase.from('admin_saved_queries').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
