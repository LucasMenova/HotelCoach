/**
 * POST /api/payments/[id]/capture  { amount? } — captura caução autorizada
 * (total ou parcial). Gerente/proprietário. Lança no folio.
 */
import { NextResponse } from 'next/server'
import { capturePayment } from '@/lib/integrations/payments/server'
import { guard, readJson, requireUser } from '../../_lib/session'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const session = await requireUser()
  if ('response' in session) return session.response
  const g = await guard(session.auth, params.id, 'capture')
  if ('response' in g) return g.response

  const body = await readJson<{ amount: number }>(request)
  const res = await capturePayment(params.id, {
    amount: body.amount != null ? Number(body.amount) : undefined,
    actorProfileId: g.actor_id,
  })
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.httpStatus ?? 400 })
  return NextResponse.json({ ok: true, payment: res.payment })
}
