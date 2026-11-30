/**
 * POST /api/public/stay/[token]/upsell — compra de oferta.
 * { offer_id, quantity?, requested_for?, notes?, pay_now?, method? }
 *
 * stay_upsell_purchase valida janela/regras e lança no folio (ofertas sem
 * aprovação). Com pay_now, cobra via createCharge (reference.type 'upsell');
 * sem gateway configurado o pagamento fica em modo demonstração.
 */
import type { NextRequest } from 'next/server'
import { appUrl } from '@/lib/appUrl'
import { chargeAndRecord, errorStatus, guardToken, json, readJson, rpcErrorCode, stayRpc } from '@/lib/stay/server'
import type { PayMethod } from '@/lib/stay/types'

export const dynamic = 'force-dynamic'

type Body = {
  offer_id: string
  quantity: number
  requested_for: string
  notes: string
  pay_now: boolean
  method: PayMethod
}

type PurchaseResult = {
  ok: boolean
  error?: string
  reason?: string
  order_id?: string
  property_id?: string
  status?: string
  title?: string
  total_amount?: number
  requires_approval?: boolean
  needs_charge?: boolean
  charge?: {
    amount: number
    description: string
    customer: { name?: string | null; email?: string | null; phone?: string | null; cpf?: string | null }
  } | null
}

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const blocked = guardToken(req, params.token, 'write')
  if (blocked) return blocked

  const body = await readJson<Body>(req)
  if (typeof body.offer_id !== 'string') return json({ ok: false, error: 'invalid_request' }, 400)

  let requestedFor: string | null = null
  if (typeof body.requested_for === 'string' && body.requested_for) {
    const d = new Date(body.requested_for)
    if (Number.isNaN(d.getTime())) return json({ ok: false, error: 'invalid_schedule' }, 400)
    requestedFor = d.toISOString()
  }
  const method: PayMethod = body.method === 'card' ? 'card' : 'pix'

  const { data, error } = await stayRpc<PurchaseResult>('stay_upsell_purchase', {
    p_token: params.token,
    p_offer_id: body.offer_id.slice(0, 80),
    p_quantity: Math.min(Math.max(Math.floor(Number(body.quantity) || 1), 1), 20),
    p_requested_for: requestedFor,
    p_notes: typeof body.notes === 'string' ? body.notes.slice(0, 500) : null,
    p_pay_now: body.pay_now === true,
  })
  if (error) {
    const code = rpcErrorCode(error)
    return json({ ok: false, error: code }, errorStatus(code))
  }
  if (!data) return json({ ok: false, error: 'service_unavailable' }, 503)
  if (!data.ok) return json(data, errorStatus(data.error ?? 'unavailable'))

  let payment = null
  if (data.needs_charge && data.charge && data.order_id && data.property_id) {
    payment = await chargeAndRecord({
      token: params.token,
      propertyId: data.property_id,
      refType: 'upsell',
      refId: data.order_id,
      amount: data.charge.amount,
      method,
      description: data.charge.description,
      customer: data.charge.customer,
      successUrl: `${appUrl()}/stay/${params.token}?pago=1`,
    })
  }

  return json({
    ok: true,
    order_id: data.order_id,
    status: data.status,
    title: data.title,
    total_amount: data.total_amount,
    requires_approval: data.requires_approval,
    payment,
  })
}
