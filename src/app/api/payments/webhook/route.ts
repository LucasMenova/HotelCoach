/**
 * POST /api/payments/webhook
 *
 * Endpoint público (sem auth) que recebe callback do provider de pagamento.
 * Valida assinatura HMAC e atualiza payments.status quando pago/refunded/expired.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { getPaymentProvider, isPaymentConfigured } from '@/lib/integrations/payments'

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!isPaymentConfigured()) {
    return NextResponse.json({ ok: true, ignored: 'provider_not_configured' })
  }

  const rawBody = await request.text()
  const signature = request.headers.get('x-signature')
    || request.headers.get('asaas-access-token')
    || request.headers.get('stripe-signature')

  const provider = getPaymentProvider()
  const v = provider.verifyWebhook(rawBody, signature)
  if (!v.valid) {
    return NextResponse.json({ ok: false, error: 'invalid_signature' }, { status: 401 })
  }

  // Estrutura comum esperada após verifyWebhook (provider-specific aplicará shape):
  // { event: 'PAYMENT_CONFIRMED', payment: { id (external_id), status, paid_at? } }
  const payload = v.payload as { event?: string; payment?: { id?: string; status?: string; paid_at?: string } } | undefined

  if (!payload?.payment?.id) {
    return NextResponse.json({ ok: false, error: 'missing_payment_id' }, { status: 400 })
  }

  const svc = getServiceClient()
  const { data: pay } = await svc
    .from('payments')
    .select('id, status')
    .eq('provider', provider.name)
    .eq('external_id', payload.payment.id)
    .maybeSingle()

  if (!pay) {
    return NextResponse.json({ ok: false, error: 'payment_not_found' }, { status: 404 })
  }

  // Translate provider status → Domus status
  const newStatus = mapProviderStatus(payload.event, payload.payment.status)
  if (!newStatus) {
    return NextResponse.json({ ok: true, ignored: 'unknown_status' })
  }

  await svc.from('payments').update({
    status: newStatus,
    paid_at: newStatus === 'paid' ? (payload.payment.paid_at || new Date().toISOString()) : undefined,
    updated_at: new Date().toISOString(),
  }).eq('id', pay.id)

  return NextResponse.json({ ok: true, payment_id: pay.id, status: newStatus })
}

function mapProviderStatus(event?: string, status?: string): 'paid' | 'failed' | 'refunded' | 'expired' | null {
  const ev = (event || '').toUpperCase()
  const st = (status || '').toUpperCase()

  if (ev.includes('CONFIRMED') || ev.includes('RECEIVED') || st === 'PAID' || st === 'CONFIRMED') return 'paid'
  if (ev.includes('REFUNDED')  || st === 'REFUNDED') return 'refunded'
  if (ev.includes('EXPIRED')   || st === 'EXPIRED')  return 'expired'
  if (ev.includes('FAILED')    || st === 'FAILED' || st === 'DECLINED') return 'failed'
  return null
}
