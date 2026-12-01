/**
 * GET /api/public/stay/[token] — portal do hóspede (sem login).
 *
 * O token é a credencial: stay_portal_get (service role) valida, concilia
 * cobranças pendentes e devolve só dados da reserva do token. O modo de
 * pagamento (live / sandbox / demo) é calculado aqui, sem expor segredos.
 */
import type { NextRequest } from 'next/server'
import { errorStatus, guardToken, json, paymentsMode, stayRpc } from '@/lib/stay/server'
import type { StayPortal, StayPortalError } from '@/lib/stay/types'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: { token: string } }) {
  const blocked = guardToken(req, params.token, 'read')
  if (blocked) return blocked

  const { data, error } = await stayRpc<Omit<StayPortal, 'payments'> | StayPortalError>('stay_portal_get', {
    p_token: params.token,
  })
  if (error || !data) return json({ ok: false, error: 'service_unavailable' }, 503)
  if (!data.ok) return json(data, errorStatus(data.error))

  const mode = await paymentsMode(data.hotel.property_id)
  return json({ ...data, payments: { mode } })
}
