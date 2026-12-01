/**
 * Pagar.me (API v5 / core) — Pix, boleto e checkout de cartão, com
 * pré-autorização (checkout.credit_card.capture = false).
 *
 * Docs: https://docs.pagar.me
 *   POST   /orders                     pedido (code = payments.id). Pix: charges[].last_transaction
 *                                      { qr_code, qr_code_url, expires_at }. Boleto: { url, pdf, line }.
 *                                      Checkout: checkouts[].payment_url.
 *   GET    /orders/{id}                estado do pedido e cobranças
 *   POST   /charges/{id}/capture       captura ({ amount } em centavos, opcional)
 *   DELETE /charges/{id}               cancela/estorna ({ amount } opcional = parcial)
 *   PATCH  /orders/{id}/closed         fecha pedido sem cobrança ({ status: 'canceled' })
 * Webhooks v5 não são assinados: a autenticidade vem de reler o pedido na
 * API com a chave do hotel (e, se configurado, Basic auth no endpoint).
 */
import 'server-only'
import { timingSafeEqual } from 'node:crypto'
import type { PaymentStatus } from '../types'
import { arr, brDocument, httpJson, num, obj, onlyDigits, providerErrorMessage, str, type Json } from '../http.server'
import type { AdapterContext, AdapterStatus, PaymentAdapter } from './types'

const BASE = 'https://api.pagar.me/core/v5'

function headers(ctx: AdapterContext, idempotencyKey?: string): Record<string, string> {
  const auth = Buffer.from(`${ctx.secrets.secret_key ?? ''}:`).toString('base64')
  const h: Record<string, string> = { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' }
  if (idempotencyKey) h['Idempotency-Key'] = idempotencyKey
  return h
}

const cents = (v: number) => Math.round(v * 100)
const fromCents = (v: unknown) => {
  const n = num(v)
  return n == null ? undefined : Math.round(n) / 100
}

function phones(raw: string | undefined): Json | undefined {
  let d = onlyDigits(raw)
  if (!d) return undefined
  let country = '55'
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2)
  else if (d.length > 11) {
    country = d.slice(0, d.length - 11)
    d = d.slice(-11)
  }
  if (d.length < 10) return undefined
  return { mobile_phone: { country_code: country, area_code: d.slice(0, 2), number: d.slice(2) } }
}

function customer(c: { name?: string; email?: string; cpf?: string; phone?: string }): Json {
  const doc = brDocument(c.cpf)
  return {
    name: c.name || 'Hóspede',
    email: c.email || undefined,
    type: doc?.type === 'CNPJ' ? 'company' : 'individual',
    document: doc?.number,
    document_type: doc?.type,
    phones: phones(c.phone),
  }
}

function latestCharge(order: Json): Json {
  const charges = arr(order.charges)
  return charges[charges.length - 1] ?? {}
}

function mapCharge(order: Json, charge: Json): PaymentStatus | null {
  const cs = str(charge.status)
  const tx = str(obj(charge.last_transaction).status) ?? ''
  if (!cs) {
    const os = str(order.status)
    if (os === 'canceled') return 'cancelled'
    if (os === 'failed') return 'failed'
    if (os === 'paid') return 'paid'
    return 'pending'
  }
  switch (cs) {
    case 'paid':
    case 'overpaid':
    case 'underpaid':
      return 'paid'
    case 'pending':
    case 'processing':
      return tx === 'authorized_pending_capture' || tx === 'waiting_capture' ? 'authorized' : 'pending'
    case 'failed':
      return 'failed'
    case 'canceled':
      return (num(charge.paid_amount) ?? 0) > 0 || tx.includes('refund') ? 'refunded' : 'cancelled'
    case 'chargedback':
      return 'refunded'
    default:
      return null
  }
}

function paidMethod(m: string | undefined): 'pix' | 'card' | 'boleto' | 'debit' | undefined {
  if (m === 'pix') return 'pix'
  if (m === 'credit_card') return 'card'
  if (m === 'debit_card') return 'debit'
  if (m === 'boleto') return 'boleto'
  return undefined
}

function readOrder(order: Json, paymentId: string): AdapterStatus {
  const code = str(order.code)
  const meta = str(obj(order.metadata).mobius_payment_id)
  const refs = [code, meta].filter((v): v is string => !!v)
  if (refs.length && !refs.includes(paymentId)) return { ok: false, error: 'reference_mismatch' }
  const charge = latestCharge(order)
  const tx = obj(charge.last_transaction)
  const card = obj(tx.card)
  const status = mapCharge(order, charge)
  const refunded = fromCents(charge.canceled_amount)
  const gw = arr(obj(tx.gateway_response).errors)
  return {
    ok: true,
    status,
    externalId: str(order.id),
    paidAt: str(charge.paid_at),
    cardBrand: str(card.brand)?.toLowerCase(),
    cardLast4: str(card.last_four_digits),
    installments: num(tx.installments),
    refundedAmount: status === 'refunded' || status === 'paid' ? (refunded && refunded > 0 ? refunded : undefined) : undefined,
    capturedAmount: status === 'paid' ? fromCents(charge.paid_amount) : undefined,
    paidMethod: paidMethod(str(charge.payment_method)),
    errorMessage: status === 'failed' ? str(gw[0]?.message) ?? str(tx.acquirer_message) ?? 'Pagamento recusado.' : undefined,
    providerData: { order_id: str(order.id), charge_id: str(charge.id) },
    raw: [str(charge.status) ?? str(order.status), str(tx.status)].filter(Boolean).join(':'),
  }
}

async function fetchOrder(ctx: AdapterContext, orderId: string) {
  return httpJson(`${BASE}/orders/${encodeURIComponent(orderId)}`, { headers: headers(ctx) })
}

async function resolveChargeId(ctx: AdapterContext, externalId: string, pd: Record<string, unknown>): Promise<string | undefined> {
  const known = str(pd.charge_id)
  if (known) return known
  const r = await fetchOrder(ctx, str(pd.order_id) ?? externalId)
  return r.ok ? str(latestCharge(r.data).id) : undefined
}

/** QR do Pagar.me vem como URL de imagem; converte em base64 (só hosts do Pagar.me). */
async function qrToBase64(url: string | undefined): Promise<string | undefined> {
  if (!url) return undefined
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' || !/(^|\.)pagar\.me$/.test(u.hostname)) return undefined
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 8000)
    try {
      const res = await fetch(u, { signal: ctrl.signal, cache: 'no-store' })
      if (!res.ok) return undefined
      const buf = Buffer.from(await res.arrayBuffer())
      return buf.length && buf.length < 512_000 ? buf.toString('base64') : undefined
    } finally {
      clearTimeout(t)
    }
  } catch {
    return undefined
  }
}

export const pagarmeAdapter: PaymentAdapter = {
  id: 'pagarme',
  name: 'Pagar.me',
  supports: { pix: true, card: true, boleto: true, authorizeOnly: true },

  async createCharge(ctx, req) {
    const amount = cents(req.amount)
    const seconds = Math.max(60, Math.round((req.expiresAt.getTime() - Date.now()) / 1000))
    const doc = brDocument(req.customer.cpf)
    if ((req.method === 'pix' || req.method === 'boleto') && !doc) {
      return { ok: false, code: 'invalid', error: 'O Pagar.me exige CPF ou CNPJ do pagador para Pix e boleto.' }
    }
    if (!req.customer.email) return { ok: false, code: 'invalid', error: 'Informe o e-mail do hóspede para cobrar no Pagar.me.' }

    let payment: Json
    if (req.method === 'pix') {
      payment = { payment_method: 'pix', pix: { expires_in: seconds } }
    } else if (req.method === 'boleto') {
      payment = {
        payment_method: 'boleto',
        boleto: { due_at: req.expiresAt.toISOString(), instructions: 'Não receber após o vencimento.' },
      }
    } else {
      const accepted = req.method === 'card' || req.authorizeOnly ? ['credit_card'] : ['credit_card', 'pix', 'boleto']
      payment = {
        payment_method: 'checkout',
        amount,
        checkout: {
          expires_in: Math.max(1, Math.round(seconds / 60)),
          accepted_payment_methods: accepted,
          success_url: req.successUrl || undefined,
          skip_checkout_success_page: false,
          customer_editable: true,
          billing_address_editable: true,
          credit_card: {
            capture: !req.authorizeOnly,
            statement_descriptor: String(ctx.config.statement_descriptor ?? '').slice(0, 13) || undefined,
            installments: req.authorizeOnly
              ? [{ number: 1, total: amount }]
              : [1, 2, 3].map((n) => ({ number: n, total: amount })),
          },
          pix: accepted.includes('pix') ? { expires_in: seconds } : undefined,
          boleto: accepted.includes('boleto') ? { due_at: req.expiresAt.toISOString() } : undefined,
        },
      }
    }

    const r = await httpJson(`${BASE}/orders`, {
      method: 'POST',
      headers: headers(ctx, `mobius-${req.paymentId}`),
      body: JSON.stringify({
        code: req.paymentId,
        items: [{ amount, description: req.description.slice(0, 250), quantity: 1, code: req.paymentId }],
        customer: customer(req.customer),
        payments: [payment],
        metadata: { mobius_payment_id: req.paymentId },
        closed: true,
      }),
    })
    if (!r.ok || !str(r.data.id)) {
      return { ok: false, code: 'provider_error', error: providerErrorMessage(r, 'O Pagar.me recusou o pedido.') }
    }
    const order = r.data
    const charge = latestCharge(order)
    const tx = obj(charge.last_transaction)
    const st = mapCharge(order, charge)
    if (st === 'failed') {
      const gw = arr(obj(tx.gateway_response).errors)
      return { ok: false, code: 'provider_error', error: str(gw[0]?.message) ?? 'O Pagar.me recusou a cobrança.' }
    }
    const checkout = arr(order.checkouts)[0]
    const qrCode = str(tx.qr_code)
    return {
      ok: true,
      externalId: String(order.id),
      status: st === 'paid' || st === 'authorized' ? st : 'pending',
      pix: qrCode
        ? { copyPaste: qrCode, qrCodeBase64: await qrToBase64(str(tx.qr_code_url)), expiresAt: str(tx.expires_at) }
        : undefined,
      checkoutUrl: str(checkout?.payment_url),
      boletoUrl: str(tx.pdf) ?? str(tx.url),
      boletoLine: str(tx.line),
      providerData: { order_id: String(order.id), charge_id: str(charge.id), qr_code_url: str(tx.qr_code_url) },
    }
  },

  async getStatus(ctx, externalId, pd, paymentId) {
    const r = await fetchOrder(ctx, str(pd.order_id) ?? externalId)
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'Não foi possível consultar o pedido no Pagar.me.') }
    return readOrder(r.data, paymentId)
  },

  async capture(ctx, externalId, pd, amount) {
    const chargeId = await resolveChargeId(ctx, externalId, pd)
    if (!chargeId) return { ok: false, error: 'Cobrança não encontrada no Pagar.me.' }
    const r = await httpJson(`${BASE}/charges/${encodeURIComponent(chargeId)}/capture`, {
      method: 'POST',
      headers: headers(ctx, `mobius-capture-${chargeId}`),
      body: JSON.stringify(amount != null ? { amount: cents(amount) } : {}),
    })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Pagar.me recusou a captura.') }
    return { ok: true, status: 'paid', amount: fromCents(r.data.paid_amount) ?? amount, providerData: { charge_id: chargeId } }
  },

  async cancel(ctx, externalId, pd) {
    const chargeId = await resolveChargeId(ctx, externalId, pd)
    if (chargeId) {
      const r = await httpJson(`${BASE}/charges/${encodeURIComponent(chargeId)}`, {
        method: 'DELETE',
        headers: headers(ctx),
      })
      if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Pagar.me recusou o cancelamento.') }
      return { ok: true, status: 'cancelled', providerData: { charge_id: chargeId } }
    }
    // Checkout ainda sem cobrança: fecha o pedido como cancelado.
    const orderId = str(pd.order_id) ?? externalId
    const r = await httpJson(`${BASE}/orders/${encodeURIComponent(orderId)}/closed`, {
      method: 'PATCH',
      headers: headers(ctx),
      body: JSON.stringify({ status: 'canceled' }),
    })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Pagar.me recusou o cancelamento do pedido.') }
    return { ok: true, status: 'cancelled' }
  },

  async refund(ctx, externalId, pd, amount, reason) {
    const chargeId = await resolveChargeId(ctx, externalId, pd)
    if (!chargeId) return { ok: false, error: 'Cobrança não encontrada no Pagar.me.' }
    const r = await httpJson(`${BASE}/charges/${encodeURIComponent(chargeId)}`, {
      method: 'DELETE',
      headers: headers(ctx),
      body: JSON.stringify({
        amount: amount != null ? cents(amount) : undefined,
        reason: reason?.slice(0, 250) || undefined,
      }),
    })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Pagar.me recusou o estorno.') }
    return { ok: true, amount, providerData: { charge_id: chargeId } }
  },

  parseWebhook({ body }) {
    const type = str(body.type) ?? ''
    const data = obj(body.data)
    const order = obj(data.order)
    const isOrder = type.startsWith('order.')
    const isCharge = type.startsWith('charge.')
    const ref = isOrder
      ? str(data.code) ?? str(obj(data.metadata).mobius_payment_id)
      : str(order.code) ?? str(obj(order.metadata).mobius_payment_id) ?? str(obj(data.metadata).mobius_payment_id)
    const externalId = isOrder ? str(data.id) : str(order.id) ?? str(data.order_id)
    return { relevant: (isOrder || isCharge) && !!(ref || externalId), ref, externalId, eventId: str(body.id), eventType: type }
  },

  verifyWebhook(ctx, { headers: h }) {
    // Opcional: Basic auth configurado no endpoint do webhook no painel.
    const user = ctx.secrets.webhook_user
    const pass = ctx.secrets.webhook_password
    if (!user || !pass) return 'unverified'
    const expected = Buffer.from(`Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`)
    const got = Buffer.from(h.get('authorization') ?? '')
    return got.length === expected.length && timingSafeEqual(got, expected) ? 'valid' : 'invalid'
  },
}
