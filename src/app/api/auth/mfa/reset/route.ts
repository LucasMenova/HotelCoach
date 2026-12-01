/**
 * POST /api/auth/mfa/reset — proprietário redefine a verificação em duas
 * etapas de um membro do hotel (celular perdido, sem códigos).
 *
 * Autorização no banco (auth_mfa_member_reset_check): papel owner na
 * propriedade, AAL2 se o owner tiver fator, alvo membro do mesmo hotel.
 * A remoção dos fatores usa o service role. Fica em event_log.
 *
 * Body: { property_id, auth_user_id } → { ok, removed }
 */
import { NextResponse } from 'next/server'
import { deleteAllFactors, jsonError, mfaSessionClient } from '../_lib/admin'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: Request) {
  let propertyId = ''
  let targetId = ''
  try {
    const body = (await request.json()) as { property_id?: unknown; auth_user_id?: unknown }
    propertyId = typeof body.property_id === 'string' ? body.property_id : ''
    targetId = typeof body.auth_user_id === 'string' ? body.auth_user_id : ''
  } catch {
    return jsonError('invalid_body', 400)
  }
  if (!propertyId || !UUID_RE.test(targetId)) return jsonError('invalid_body', 400)

  const auth = mfaSessionClient()
  const {
    data: { user },
  } = await auth.auth.getUser()
  if (!user) return jsonError('unauthenticated', 401)

  const { data, error } = await auth.rpc('auth_mfa_member_reset_check', {
    p_property_id: propertyId,
    p_auth_user_id: targetId,
  })
  const check = data as { ok: boolean; error?: string } | null
  if (error || !check) return jsonError('check_failed', 500)
  if (!check.ok) {
    const status = check.error === 'forbidden' || check.error === 'aal2_required' ? 403 : 400
    return jsonError(check.error ?? 'forbidden', status)
  }

  const removed = await deleteAllFactors(targetId)
  if (!removed.ok) return jsonError(removed.error, 502)
  return NextResponse.json({ ok: true, removed: removed.removed })
}
