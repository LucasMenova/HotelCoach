// POST /api/cron/run — admin-only proxy that invokes the platform edge
// function's /cron/:job endpoint with the internal key. Keeps the key on
// the server; the browser only knows the admin session cookie.

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@/lib/supabase-server'

const ALLOWED = new Set(['monthly-digest', 'deviation-detect', 'preventive-due'])

export async function POST(request: NextRequest) {
  // 1. Verify caller is admin
  const supabase = createServerClient()
  const { data: auth } = await supabase.auth.getUser()
  const isAdmin = Boolean(auth.user?.app_metadata?.admin_access === true)
  if (!auth.user || !isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // 2. Parse body
  let body: { endpoint?: string } = {}
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const endpoint = body.endpoint
  if (!endpoint || !ALLOWED.has(endpoint)) {
    return NextResponse.json(
      { error: `Endpoint must be one of ${Array.from(ALLOWED).join(', ')}` },
      { status: 400 },
    )
  }

  // 3. Call platform edge function with internal key
  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const internalKey = process.env.INTERNAL_EVENT_KEY
  if (!baseUrl || !internalKey) {
    return NextResponse.json(
      { error: 'Server misconfigured: INTERNAL_EVENT_KEY missing' },
      { status: 500 },
    )
  }

  try {
    const res = await fetch(`${baseUrl}/functions/v1/platform/cron/${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-key': internalKey,
      },
      body: '{}',
    })
    const text = await res.text()
    let parsed: any
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = { raw: text }
    }
    if (!res.ok) {
      return NextResponse.json(
        { error: parsed?.error ?? `Edge function ${res.status}`, details: parsed },
        { status: res.status },
      )
    }
    return NextResponse.json(parsed)
  } catch (err: any) {
    return NextResponse.json({ error: err.message ?? 'Network error' }, { status: 500 })
  }
}
