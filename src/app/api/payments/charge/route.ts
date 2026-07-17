/**
 * POST /api/payments/charge
 *
 * Fluxo:
 *   1. Aceita { folio_id, amount?, method, customer_*, description? }
 *   2. RPC payment_queue_from_folio → cria payments.status='pending'
 *   3. Chama provider.charge() → atualiza com external_id, qr_code, etc
 *   4. Retorna pra cliente (UI mostra QR / redireciona pra checkout)
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'
import { getPaymentProvider, isPaymentConfigured } from '@/lib/integrations/payments'

type Body = {
  folio_id?: string
  amount?: number
  method?: 'pix' | 'card' | 'boleto' | 'auto'
  customer_name?: string
  customer_email?: string
  description?: string
}

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  let body: Body = {}
  try { body = await request.json() } catch {}
  if (!body.folio_id) {
    return NextResponse.json({ ok: false, error: 'missing_folio_id' }, { status: 400 })
  }

  const cookieStore = cookies()
  const auth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })

  // 1. Queue
  const { data: queueRes, error: queueErr } = await auth.rpc('payment_queue_from_folio', {
    p_folio_id: body.folio_id,
    p_amount: body.amount ?? null,
    p_method: body.method ?? 'auto',
    p_customer_name: body.customer_name ?? null,
    p_customer_email: body.customer_email ?? null,
    p_description: body.description ?? null,
  })
  if (queueErr || !queueRes?.ok) {
    return NextResponse.json({ ok: false, error: queueErr?.message || queueRes?.error }, { status: 400 })
  }

  const paymentId: string = queueRes.payment_id
  const amount: number = queueRes.amount

  if (!isPaymentConfigured()) {
    return NextResponse.json({
      ok: false,
      error: 'provider_not_configured',
      message: 'Pagamento foi enfileirado. Configure PAYMENT_PROVIDER + PAYMENT_API_KEY pra cobrar.',
      payment_id: paymentId,
      amount,
      status: 'pending',
    }, { status: 501 })
  }

  // 2. Chama provider
  const provider = getPaymentProvider()
  const svc = getServiceClient()

  const { data: pay } = await svc.from('payments').select('*').eq('id', paymentId).single()
  if (!pay) return NextResponse.json({ ok: false, error: 'payment_not_found' }, { status: 500 })

  const result = await provider.charge({
    payment_id: paymentId,
    property_id: pay.property_id,
    amount,
    currency: 'BRL',
    method: body.method ?? 'auto',
    customer_name: body.customer_name,
    customer_email: body.customer_email,
    description: body.description,
    webhook_url: `${process.env.NEXT_PUBLIC_DOMUS_URL || 'https://domus-nu-three.vercel.app'}/api/payments/webhook`,
  })

  if (!result.ok) {
    await svc.from('payments').update({
      status: 'failed',
      error_message: result.error,
      provider: provider.name,
      updated_at: new Date().toISOString(),
    }).eq('id', paymentId)
    return NextResponse.json({ ok: false, error: result.error, payment_id: paymentId }, { status: 502 })
  }

  await svc.from('payments').update({
    provider: provider.name,
    external_id: result.external_id,
    status: result.status,
    pix_qr_code: result.pix_qr_code ?? null,
    pix_copy_paste: result.pix_copy_paste ?? null,
    checkout_url: result.checkout_url ?? null,
    expires_at: result.expires_at ?? null,
    paid_at: result.status === 'paid' ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  }).eq('id', paymentId)

  return NextResponse.json({
    ok: true,
    payment_id: paymentId,
    amount,
    status: result.status,
    pix_qr_code: result.pix_qr_code,
    pix_copy_paste: result.pix_copy_paste,
    checkout_url: result.checkout_url,
    expires_at: result.expires_at,
  })
}
