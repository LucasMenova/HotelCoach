/**
 * POST /api/payments/charge
 *
 * STUB — Sprint 4C (Pagamento online). Provedor ainda não definido.
 *
 * Quando ligado:
 *   - Asaas: cria cobrança Pix + cartão, devolve invoiceUrl + qrCode.
 *   - Stripe: cria PaymentIntent + retorna clientSecret pro Elements.
 *   - O webhook do provedor cairá em /api/payments/webhook e marcará
 *     a reserva/folio como paid.
 *
 * Body esperado:
 *   { reservation_id, folio_id, amount, method: 'pix' | 'card' | 'auto' }
 */
import { NextRequest, NextResponse } from 'next/server'

type ChargeBody = {
  reservation_id?: string
  folio_id?: string
  amount?: number
  method?: 'pix' | 'card' | 'auto'
  customer_email?: string
  customer_name?: string
  description?: string
}

export async function POST(request: NextRequest) {
  let body: ChargeBody = {}
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 })
  }

  if (!body.amount || body.amount <= 0) {
    return NextResponse.json(
      { ok: false, error: 'missing_required_fields', required: ['amount'] },
      { status: 400 },
    )
  }

  return NextResponse.json(
    {
      ok: false,
      error: 'provider_not_configured',
      message: 'Configure PAYMENT_PROVIDER em .env (asaas | stripe | mercadopago) pra cobrar.',
      _expected_success_shape: {
        ok: true,
        charge: {
          id: 'pay_xxx',
          status: 'pending', // pending | paid | failed | refunded
          method: body.method || 'auto',
          amount: body.amount,
          // Pix:
          pix_qr_code: null,
          pix_copy_paste: null,
          // Cartão:
          checkout_url: null,
          client_secret: null,
          // Sempre:
          expires_at: null,
        },
      },
    },
    { status: 501 },
  )
}
