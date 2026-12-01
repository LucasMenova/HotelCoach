/**
 * POST /api/payments/[id]/refund  { amount?, reason? } — estorno total
 * (sem amount) ou parcial. Gerente/proprietário. Lança o estorno no folio.
 */
import { NextResponse } from 'next/server'
import { refundPayment } from '@/lib/integrations/payments/server'
import { guard, readJson, requireUser } from '../../_lib/session'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const session = await requireUser()
  if ('response' in session) return session.response
  const g = await guard(session.auth, params.id, 'refund')
  if ('response' in g) return g.response

  const body = await readJson<{ amount: number; reason: string }>(request)
  const res = await refundPayment(params.id, {
    amount: body.amount != null && String(body.amount) !== '' ? Number(body.amount) : undefined,
    reason: body.reason,
    actorProfileId: g.actor_id,
  })
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.httpStatus ?? 400 })
  return NextResponse.json({ ok: true, payment: res.payment })
}
