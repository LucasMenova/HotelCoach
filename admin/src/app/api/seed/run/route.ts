// POST /api/seed/run — invoke admin_seed_property / admin_delete_seed_data
// via RPC. Admin-only. Dry-run is the default.
//
// Body: {
//   propertyId: string
//   daysBack?: number (1-90)
//   dryRun?: boolean
//   action?: 'seed' | 'delete'
// }

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@/lib/supabase-server'

type Body = {
  propertyId?: string
  daysBack?: number
  dryRun?: boolean
  action?: 'seed' | 'delete'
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

  const propertyId = body.propertyId?.trim()
  if (!propertyId) {
    return NextResponse.json({ error: 'propertyId is required' }, { status: 400 })
  }

  const action = body.action ?? 'seed'

  if (action === 'delete') {
    const { data, error } = await supabase.rpc('admin_delete_seed_data', {
      p_property_id: propertyId,
    })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json(data)
  }

  // seed
  const daysBack = Math.min(Math.max(Number(body.daysBack ?? 30) || 30, 1), 90)
  const dryRun = body.dryRun ?? true

  const { data, error } = await supabase.rpc('admin_seed_property', {
    p_property_id: propertyId,
    p_days_back: daysBack,
    p_dry_run: dryRun,
  })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}
