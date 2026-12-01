/**
 * POST /api/account/cookie-consent — registra consentimento de cookies.
 *
 * Chamado pelo CookieBanner quando o usuário decide. Body:
 *   { decidedAt: ISO, functional: bool, analytics: bool }
 *
 * Sem auth → registra apenas no localStorage (banner se vira).
 * Com auth → persiste no profile pra sincronizar entre dispositivos.
 */
import { NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const supabase = createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    // Sem usuário — apenas confirma recebimento (banner segura no localStorage)
    return NextResponse.json({ ok: true, persisted: false })
  }

  let body: { decidedAt?: string; functional?: boolean; analytics?: boolean }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 })
  }

  // profiles.id é texto próprio; o vínculo com o auth é auth_user_id.
  const { data, error } = await supabase
    .from('profiles')
    .update({
      cookies_consent_at: body.decidedAt || new Date().toISOString(),
      cookies_consent_functional: Boolean(body.functional),
      cookies_consent_analytics: Boolean(body.analytics),
    })
    .eq('auth_user_id', user.id)
    .select('id')

  if (error) {
    console.error('[/api/account/cookie-consent]', error)
    return NextResponse.json({ error: 'persist_failed' }, { status: 500 })
  }

  return NextResponse.json({ ok: true, persisted: (data?.length ?? 0) > 0 })
}
