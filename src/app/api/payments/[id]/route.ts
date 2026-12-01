/**
 * GET /api/payments/[id] — estado da cobrança (membro do hotel).
 *   ?refresh=1  relê o provedor antes de responder (polling da tela de
 *               cobrança; simuladas não mudam aqui).
 */
import { NextResponse } from 'next/server'
import { getPaymentSnapshot, refreshPayment } from '@/lib/integrations/payments/server'
import { guard, requireUser } from '../_lib/session'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const session = await requireUser()
  if ('response' in session) return session.response
  const g = await guard(session.auth, params.id, 'view')
  if ('response' in g) return g.response

  const url = new URL(request.url)
  const refresh = url.searchParams.get('refresh')
  if (refresh === '1' || refresh === 'force') {
    const res = await refreshPayment(params.id, { force: refresh === 'force' })
    if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.httpStatus ?? 502 })
    return NextResponse.json({ ok: true, payment: res.payment })
  }

  const payment = await getPaymentSnapshot(params.id)
  if (!payment) return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 })
  return NextResponse.json({ ok: true, payment })
}
