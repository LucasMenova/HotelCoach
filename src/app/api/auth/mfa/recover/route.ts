/**
 * POST /api/auth/mfa/recover — entra com código de recuperação.
 *
 * Exige sessão AAL1 (senha já conferida no /login). O código é validado e
 * consumido no banco (auth_mfa_recovery_consume: hash + limite de 5 erros
 * em 15 min); depois os fatores TOTP do usuário são removidos com o service
 * role. O usuário segue sem fator e, se a política do hotel exigir, o
 * middleware o leva a cadastrar um novo autenticador.
 *
 * Body: { code: "ABCDE-FGH23" } → { ok, remaining, removed }
 */
import { NextResponse } from 'next/server'
import { deleteAllFactors, jsonError, mfaSessionClient } from '../_lib/admin'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  let code = ''
  try {
    const body = (await request.json()) as { code?: unknown }
    code = typeof body.code === 'string' ? body.code.slice(0, 40) : ''
  } catch {
    return jsonError('invalid_body', 400)
  }
  if (!code.trim()) return jsonError('invalid_code', 400)

  const auth = mfaSessionClient()
  const {
    data: { user },
  } = await auth.auth.getUser()
  if (!user) return jsonError('unauthenticated', 401)

  const { data, error } = await auth.rpc('auth_mfa_recovery_consume', { p_code: code })
  const res = data as { ok: boolean; error?: string; remaining?: number; attempts_left?: number; retry_after_minutes?: number } | null
  if (error || !res) return jsonError('consume_failed', 500)
  if (!res.ok) {
    const status = res.error === 'rate_limited' ? 429 : res.error === 'unauthenticated' ? 401 : 400
    return jsonError(res.error ?? 'invalid_code', status, {
      attempts_left: res.attempts_left,
      retry_after_minutes: res.retry_after_minutes,
    })
  }

  const removed = await deleteAllFactors(user.id)
  if (!removed.ok) return jsonError(removed.error, 502, { code_consumed: true })

  return NextResponse.json({ ok: true, remaining: res.remaining ?? 0, removed: removed.removed })
}
