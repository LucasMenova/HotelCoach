/**
 * POST /api/payments/[id]/cancel  { reason? } — cancela cobrança pendente
 * ou libera caução autorizada. Gerente/proprietário.
 */
import { NextResponse } from 'next/server'
import { cancelPayment } from '@/lib/integrations/payments/server'
import { guard, readJson, requireUser } from '../../_lib/session'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const session = await requireUser()
  if ('response' in session) return session.response
  const g = await guard(session.auth, params.id, 'cancel')
  if ('response' in g) return g.response

  const body = await readJson<{ reason: string }>(request)
  const res = await cancelPayment(params.id, { reason: body.reason, actorProfileId: g.actor_id })
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.httpStatus ?? 400 })
  return NextResponse.json({ ok: true, payment: res.payment })
}
