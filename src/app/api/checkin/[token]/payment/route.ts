/**
 * /api/checkin/[token]/payment — saldo e caução no check-in online.
 *
 * POST { kind: 'balance' | 'deposit', method?: 'pix' | 'card' }
 *   O valor NUNCA vem do navegador: checkin_online_payment_quote calcula o
 *   saldo (total − pagos) e a caução configurada pelo hotel. Cria a cobrança
 *   pelo contrato de pagamentos (createChargeFor, provedor do hotel ou modo
 *   demonstração) e vincula ao pré-check-in. Caução = pré-autorização no
 *   cartão (authorizeOnly). Reaproveita a cobrança aberta do mesmo tipo.
 *
 * GET ?id=<payment_id>
 *   Status da cobrança (relê o provedor) — só para cobranças deste link.
 *   Pago/autorizado atualiza o pré-check-in.
 */
import { NextResponse } from 'next/server'
import { createChargeFor, getPaymentSnapshot, refreshPayment } from '@/lib/integrations/payments/server'
import { isOpenStatus, type PaymentSnapshot } from '@/lib/integrations/payments/types'
import { appUrl } from '@/lib/appUrl'
import { fail, service, statusFor, validToken, type ServiceClient } from '../../_lib/server'

export const dynamic = 'force-dynamic'

type Quote = {
  ok: boolean
  error?: string
  closed: boolean
  property_id: string
  reservation_id: string
  confirmation_code: string
  pre_checkin_id: string | null
  pre_checkin_status: string | null
  payment_mode: 'off' | 'optional' | 'required'
  balance_enabled: boolean
  balance_due: number
  deposit_amount: number
  folio_id: string | null
  balance_payment_id: string | null
  deposit_payment_id: string | null
  payment_status: string
  deposit_status: string
  customer: { name?: string | null; email?: string | null; phone?: string | null; cpf?: string | null }
}

/** Visão do hóspede: sem dados internos (provedor, folio, ids externos). */
function guestView(p: PaymentSnapshot) {
  return {
    id: p.id,
    status: p.status,
    method: p.method,
    amount: p.amount,
    simulated: p.simulated,
    authorize_only: p.authorizeOnly,
    pix: p.pix,
    checkout_url: p.checkoutUrl,
    expires_at: p.expiresAt,
    paid_at: p.paidAt,
    authorized_at: p.authorizedAt,
  }
}

function registerStatus(kind: 'balance' | 'deposit', status: string): string {
  if (kind === 'deposit') {
    if (status === 'authorized') return 'authorized'
    if (status === 'paid' || status === 'partially_refunded') return 'paid'
    if (status === 'pending') return 'pending'
    return 'failed'
  }
  if (status === 'paid' || status === 'partially_refunded') return 'paid'
  if (status === 'pending' || status === 'authorized') return 'pending'
  return 'failed'
}

async function loadQuote(svc: ServiceClient, token: string): Promise<{ ok: true; q: Quote } | { ok: false; error: string }> {
  const { data, error } = await svc.rpc('checkin_online_payment_quote', { p_token: token })
  const q = data as Quote | null
  if (error || !q) return { ok: false, error: 'quote_failed' }
  if (!q.ok) return { ok: false, error: q.error ?? 'invalid_token' }
  return { ok: true, q }
}

export async function POST(request: Request, { params }: { params: { token: string } }) {
  const token = params.token
  if (!validToken(token)) return fail('invalid_token', 404)

  let body: { kind?: string; method?: string } = {}
  try {
    body = (await request.json()) as typeof body
  } catch {
    return fail('invalid_body', 400)
  }
  const kind = body.kind === 'deposit' ? 'deposit' : body.kind === 'balance' ? 'balance' : null
  if (!kind) return fail('invalid_kind', 400)

  const svc = service()
  if (!svc) return fail('service_unavailable', 503)
  const loaded = await loadQuote(svc, token)
  if (!loaded.ok) return fail(loaded.error, statusFor(loaded.error))
  const q = loaded.q
  if (q.closed) return fail('reservation_closed', 409)
  if (!q.pre_checkin_id) return fail('data_first', 422)
  if (q.payment_mode === 'off') return fail('payments_disabled', 409)

  const amount = kind === 'deposit' ? Number(q.deposit_amount) : Number(q.balance_due)
  if (kind === 'balance' && !q.balance_enabled) return fail('balance_not_collected', 409)
  if (!Number.isFinite(amount) || amount <= 0) return fail('nothing_due', 409)

  // Cobrança aberta do mesmo tipo e valor: reaproveita (evita duplicar Pix).
  const existingId = kind === 'deposit' ? q.deposit_payment_id : q.balance_payment_id
  if (existingId) {
    const snap = await getPaymentSnapshot(existingId)
    if (snap && isOpenStatus(snap.status) && Math.abs(snap.amount - amount) < 0.01 && (kind === 'deposit' || !body.method || snap.method === body.method)) {
      return NextResponse.json({ ok: true, reused: true, payment: guestView(snap) }, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (snap && (snap.status === 'paid' || (kind === 'deposit' && snap.status === 'authorized'))) {
      return NextResponse.json({ ok: true, reused: true, payment: guestView(snap) }, { headers: { 'Cache-Control': 'no-store' } })
    }
  }

  const method = kind === 'deposit' ? 'card' : body.method === 'card' ? 'card' : 'pix'
  const result = await createChargeFor(
    q.property_id,
    {
      amount,
      method,
      description: kind === 'deposit' ? `Caução · reserva ${q.confirmation_code}` : `Saldo da estadia · reserva ${q.confirmation_code}`,
      customer: {
        name: q.customer?.name ?? undefined,
        email: q.customer?.email ?? undefined,
        cpf: q.customer?.cpf || undefined,
        phone: q.customer?.phone ?? undefined,
      },
      reference: kind === 'deposit' ? { type: 'deposit', id: q.reservation_id } : { type: 'booking', id: q.reservation_id },
      folioId: q.folio_id ?? undefined,
      authorizeOnly: kind === 'deposit',
      successUrl: `${appUrl()}/checkin/${encodeURIComponent(token)}?pagamento=ok`,
    },
    { reservationId: q.reservation_id },
  )
  if (!result.ok) {
    const status = result.code === 'invalid' ? 400 : result.code === 'not_configured' ? 501 : 502
    return fail(result.code ?? 'provider_error', status, { message: result.error })
  }

  await svc.rpc('checkin_online_payment_register', {
    p_token: token,
    p_kind: kind,
    p_payment_id: result.paymentId,
    p_status: registerStatus(kind, result.status),
  })

  const snap = await getPaymentSnapshot(result.paymentId)
  return NextResponse.json(
    {
      ok: true,
      payment: snap
        ? guestView(snap)
        : {
            id: result.paymentId,
            status: result.status,
            method,
            amount,
            simulated: result.simulated,
            authorize_only: kind === 'deposit',
            pix: result.pix ?? null,
            checkout_url: result.checkoutUrl ?? null,
          },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function GET(request: Request, { params }: { params: { token: string } }) {
  const token = params.token
  if (!validToken(token)) return fail('invalid_token', 404)
  const id = new URL(request.url).searchParams.get('id') ?? ''
  if (!id) return fail('missing_id', 400)

  const svc = service()
  if (!svc) return fail('service_unavailable', 503)
  const loaded = await loadQuote(svc, token)
  if (!loaded.ok) return fail(loaded.error, statusFor(loaded.error))
  const q = loaded.q

  const kind = id === q.deposit_payment_id ? 'deposit' : id === q.balance_payment_id ? 'balance' : null
  if (!kind) return fail('not_found', 404)

  const refreshed = await refreshPayment(id)
  if (!refreshed.ok) return fail('not_found', refreshed.httpStatus ?? 404)
  const snap = refreshed.payment

  const next = registerStatus(kind, snap.status)
  const current = kind === 'deposit' ? q.deposit_status : q.payment_status
  if (next !== current) {
    await svc.rpc('checkin_online_payment_register', { p_token: token, p_kind: kind, p_payment_id: id, p_status: next })
  }

  return NextResponse.json({ ok: true, payment: guestView(snap) }, { headers: { 'Cache-Control': 'no-store' } })
}
