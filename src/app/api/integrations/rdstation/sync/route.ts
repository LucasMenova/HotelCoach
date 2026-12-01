/**
 * POST /api/integrations/rdstation/sync  { property_id, limit? }
 *
 * Envia ao RD Station Marketing os hóspedes com consentimento de marketing
 * (regra da 112, via marketing_sync_candidates da 123) e revoga quem perdeu
 * o consentimento. Só owner/manager da propriedade.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { syncRdStation } from '@/lib/integrations/marketing/rdstation'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(request: NextRequest) {
  let body: { property_id?: string; limit?: number } = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  if (!body.property_id || typeof body.property_id !== 'string') {
    return NextResponse.json({ ok: false, error: 'invalid_request' }, { status: 400 })
  }

  const cookieStore = cookies()
  const auth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const {
    data: { user },
  } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })

  const { data: role, error: roleErr } = await auth.rpc('user_role_for', { p_property_id: body.property_id })
  if (roleErr || (role !== 'owner' && role !== 'manager')) {
    return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })
  }

  const limit = typeof body.limit === 'number' ? body.limit : undefined
  const result = await syncRdStation(body.property_id, { limit })
  if (result.error === 'not_configured' || result.error === 'missing_credentials') {
    return NextResponse.json(result, { status: 404 })
  }
  return NextResponse.json(result, { status: result.ok ? 200 : 502 })
}
