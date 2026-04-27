/**
 * POST /api/payments/webhook
 *
 * Endpoint que o provedor de pagamento chama em mudança de status.
 * STUB — Sprint 4C.
 *
 * Quando ligado:
 *   - Validará assinatura HMAC do provedor.
 *   - Marcará folio_id como paid (ou refunded), criará lançamento
 *     em payments e emitirá event_log: payment.received.
 *   - Asaas usa POST com body JSON; Stripe usa header Stripe-Signature.
 *
 * IMPORTANTE: este endpoint precisa ser público (sem auth). Já está
 * fora do gating de role no middleware porque /api/* nunca é gateado lá.
 */
import { NextRequest, NextResponse } from 'next/server'

export async function POST(_request: NextRequest) {
  return NextResponse.json({ ok: true, ignored: 'provider_not_configured' }, { status: 200 })
}
