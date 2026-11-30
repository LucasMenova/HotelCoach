/**
 * POST /api/payments/webhook/{asaas|mercado_pago|pagarme} — público.
 *
 * Configure no painel do provedor:
 *   Asaas        → {APP}/api/payments/webhook/asaas (token = "Token do webhook")
 *   Mercado Pago → enviado automaticamente em notification_url (?ref=payments.id);
 *                  assinatura secreta opcional em "Assinatura secreta do webhook"
 *   Pagar.me     → {APP}/api/payments/webhook/pagarme (eventos order.* e charge.*)
 *
 * A cobrança/hotel é resolvida pela referência externa; o estado aplicado é
 * sempre relido da API do provedor com a credencial do hotel.
 */
import { NextResponse } from 'next/server'
import { handlePaymentWebhook } from '@/lib/integrations/payments/server'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: { provider: string } }) {
  const rawBody = await request.text()
  const res = await handlePaymentWebhook(params.provider, { headers: request.headers, rawBody, url: request.url })
  return NextResponse.json(res.body, { status: res.status })
}

/** Alguns painéis testam a URL com GET antes de salvar. */
export async function GET(_request: Request, { params }: { params: { provider: string } }) {
  const known = ['asaas', 'mercado_pago', 'mercadopago', 'pagarme'].includes(params.provider)
  return NextResponse.json({ ok: known }, { status: known ? 200 : 404 })
}
