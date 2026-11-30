/**
 * POST /api/public/stay/[token]/checkout/pay — paga o saldo do folio.
 * { method: 'pix' | 'card' }
 *
 * stay_checkout_start abre (ou retoma) o check-out expresso e devolve o
 * saldo. Cobrança via createCharge (reference.type 'checkout'); sem gateway
 * o pagamento é simulado e rotulado como demonstração. Cobrança pendente
 * (Pix já gerado) é devolvida em vez de criar outra.
 */
import type { NextRequest } from 'next/server'
import { appUrl } from '@/lib/appUrl'
import { chargeAndRecord, errorStatus, guardToken, json, readJson, stayRpc } from '@/lib/stay/server'
import type { PayMethod, PaymentInfo } from '@/lib/stay/types'

export const dynamic = 'force-dynamic'

type StartResult = {
  ok: boolean
  error?: string
  opens_on?: string
  checkout_id?: string
  property_id?: string
  amount?: number
  pending?: boolean
  payment_info?: PaymentInfo
  description?: string
  customer?: { name?: string | null; email?: string | null; phone?: string | null; cpf?: string | null }
}

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const blocked = guardToken(req, params.token, 'write')
  if (blocked) return blocked

  const body = await readJson<{ method: PayMethod }>(req)
  const method: PayMethod = body.method === 'card' ? 'card' : 'pix'

  const { data, error } = await stayRpc<StartResult>('stay_checkout_start', { p_token: params.token })
  if (error || !data) return json({ ok: false, error: 'service_unavailable' }, 503)
  if (!data.ok) return json({ ok: false, error: data.error, opens_on: data.opens_on }, errorStatus(data.error ?? 'unavailable'))

  const amount = Number(data.amount ?? 0)
  if (data.pending) {
    return json({
      ok: true,
      amount,
      payment: {
        mode: 'live',
        status: 'pending',
        pix: data.payment_info?.pix,
        checkoutUrl: data.payment_info?.checkoutUrl,
      },
    })
  }
  if (amount <= 0 || !data.checkout_id || !data.property_id) {
    return json({ ok: true, amount: 0, payment: null })
  }

  const payment = await chargeAndRecord({
    token: params.token,
    propertyId: data.property_id,
    refType: 'checkout',
    refId: data.checkout_id,
    amount,
    method,
    description: data.description ?? 'Check-out expresso',
    customer: data.customer,
    successUrl: `${appUrl()}/stay/${params.token}?pago=1`,
  })
  return json({ ok: true, amount, payment })
}
