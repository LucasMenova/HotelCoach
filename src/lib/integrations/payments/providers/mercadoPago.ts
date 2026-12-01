/**
 * Mercado Pago — Pix via API de pagamentos, cartão/boleto via Checkout Pro.
 *
 * Docs: https://www.mercadopago.com.br/developers
 *   POST /v1/payments                  Pix (payment_method_id 'pix'): point_of_interaction.transaction_data
 *                                      { qr_code, qr_code_base64, ticket_url }. Exige X-Idempotency-Key.
 *   POST /checkout/preferences         link de checkout (init_point / sandbox_init_point)
 *   GET  /v1/payments/{id}             estado; GET /v1/payments/search?external_reference=…
 *   PUT  /v1/payments/{id}             { capture: true } captura · { status: 'cancelled' } cancela
 *   POST /v1/payments/{id}/refunds     estorno total ou parcial ({ amount })
 * Webhook: header x-signature "ts=…,v1=…" = HMAC-SHA256(secret,
 *   "id:{data.id};request-id:{x-request-id};ts:{ts};").
 *
 * Pré-autorização (capture=false) no Mercado Pago exige tokenizar o cartão
 * no checkout transparente — fora do escopo do link; use Asaas ou Pagar.me.
 */
import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { PaymentStatus } from '../types'
import { arr, brDocument, httpJson, num, obj, providerErrorMessage, str, type Json } from '../http.server'
import type { AdapterContext, AdapterStatus, PaymentAdapter } from './types'

const BASE = 'https://api.mercadopago.com'

function headers(ctx: AdapterContext, idempotencyKey?: string): Record<string, string> {
  const h: Record<string, string> = {
    Authorization: `Bearer ${ctx.secrets.access_token ?? ''}`,
    'Content-Type': 'application/json',
  }
  if (idempotencyKey) h['X-Idempotency-Key'] = idempotencyKey
  return h
}

/** ISO com fuso de Brasília (-03:00), formato aceito pelo Mercado Pago. */
function mpDate(d: Date): string {
  return new Date(d.getTime() - 3 * 3600_000).toISOString().replace('Z', '-03:00')
}

function isSandbox(ctx: AdapterContext): boolean {
  return ctx.mode === 'sandbox' || (ctx.secrets.access_token ?? '').startsWith('TEST-')
}

function mapStatus(status: string | undefined, detail: string | undefined): PaymentStatus | null {
  switch (status) {
    case 'pending':
    case 'in_process':
    case 'in_mediation':
      return 'pending'
    case 'authorized':
      return 'authorized'
    case 'approved':
      return 'paid'
    case 'rejected':
      return 'failed'
    case 'cancelled':
      return detail === 'expired' ? 'expired' : 'cancelled'
    case 'refunded':
    case 'charged_back':
      return 'refunded'
    default:
      return null
  }
}

function paidMethod(type: string | undefined): 'pix' | 'card' | 'boleto' | 'debit' | undefined {
  switch (type) {
    case 'bank_transfer':
      return 'pix'
    case 'credit_card':
      return 'card'
    case 'debit_card':
    case 'prepaid_card':
      return 'debit'
    case 'ticket':
      return 'boleto'
    default:
      return undefined
  }
}

const REJECT_REASON: Record<string, string> = {
  cc_rejected_insufficient_amount: 'Saldo insuficiente.',
  cc_rejected_bad_filled_security_code: 'Código de segurança inválido.',
  cc_rejected_bad_filled_date: 'Validade do cartão inválida.',
  cc_rejected_call_for_authorize: 'O emissor pediu autorização do titular.',
  cc_rejected_high_risk: 'Recusado pela análise de risco.',
  cc_rejected_other_reason: 'Recusado pelo emissor.',
}

function readPayment(p: Json, paymentId: string): AdapterStatus {
  const ref = str(p.external_reference)
  if (ref && ref !== paymentId) return { ok: false, error: 'reference_mismatch' }
  const status = mapStatus(str(p.status), str(p.status_detail))
  const amount = num(p.transaction_amount) ?? 0
  const fee = arr(p.fee_details).reduce((s, f) => s + (num(f.amount) ?? 0), 0)
  const card = obj(p.card)
  const td = obj(p.transaction_details)
  const refunded = num(p.transaction_amount_refunded) ?? 0
  const id = str(p.id)
  return {
    ok: true,
    status,
    externalId: id,
    paidAt: str(p.date_approved),
    cardBrand: str(card.last_four_digits) ? str(p.payment_method_id) : undefined,
    cardLast4: str(card.last_four_digits),
    installments: num(p.installments),
    feeAmount: fee > 0 ? Math.round(fee * 100) / 100 : undefined,
    netAmount: num(td.net_received_amount) || undefined,
    refundedAmount: refunded > 0 ? refunded : status === 'refunded' ? amount : undefined,
    capturedAmount: status === 'paid' && p.captured === true ? amount : undefined,
    paidMethod: paidMethod(str(p.payment_type_id)),
    errorMessage: status === 'failed' ? REJECT_REASON[str(p.status_detail) ?? ''] ?? 'Pagamento recusado.' : undefined,
    providerData: id ? { mp_payment_id: id } : undefined,
    raw: [str(p.status), str(p.status_detail)].filter(Boolean).join(':'),
  }
}

async function findPaymentId(ctx: AdapterContext, externalId: string, pd: Record<string, unknown>, paymentId: string) {
  const direct = str(pd.mp_payment_id) ?? (/^\d+$/.test(externalId) ? externalId : undefined)
  if (direct) return { id: direct }
  const r = await httpJson(
    `${BASE}/v1/payments/search?external_reference=${encodeURIComponent(paymentId)}&sort=date_created&criteria=desc&limit=10`,
    { headers: headers(ctx) },
  )
  if (!r.ok) return { error: providerErrorMessage(r, 'Não foi possível consultar o Mercado Pago.') }
  const results = arr(r.data.results)
  const best = results.find((x) => x.status === 'approved') ?? results.find((x) => x.status === 'authorized') ?? results[0]
  return { id: str(best?.id), payment: best }
}

function splitName(name: string | undefined): { first_name?: string; last_name?: string } {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return {}
  return { first_name: parts[0], last_name: parts.slice(1).join(' ') || undefined }
}

export const mercadoPagoAdapter: PaymentAdapter = {
  id: 'mercado_pago',
  name: 'Mercado Pago',
  supports: { pix: true, card: true, boleto: true, authorizeOnly: false },

  async createCharge(ctx, req) {
    const notificationUrl = `${req.webhookUrl}${req.webhookUrl.includes('?') ? '&' : '?'}ref=${encodeURIComponent(req.paymentId)}`

    if (req.method === 'pix') {
      if (!req.customer.email) return { ok: false, code: 'invalid', error: 'Informe o e-mail do hóspede para Pix no Mercado Pago.' }
      const doc = brDocument(req.customer.cpf)
      const r = await httpJson(`${BASE}/v1/payments`, {
        method: 'POST',
        headers: headers(ctx, `mobius-${req.paymentId}`),
        body: JSON.stringify({
          transaction_amount: Math.round(req.amount * 100) / 100,
          description: req.description.slice(0, 250),
          payment_method_id: 'pix',
          external_reference: req.paymentId,
          notification_url: notificationUrl,
          date_of_expiration: mpDate(req.expiresAt),
          payer: {
            email: req.customer.email,
            ...splitName(req.customer.name),
            identification: doc ? { type: doc.type, number: doc.number } : undefined,
          },
        }),
      })
      const td = obj(obj(r.data.point_of_interaction).transaction_data)
      const copyPaste = str(td.qr_code)
      if (!r.ok || !str(r.data.id) || !copyPaste) {
        return { ok: false, code: 'provider_error', error: providerErrorMessage(r, 'O Mercado Pago recusou o Pix.') }
      }
      return {
        ok: true,
        externalId: String(r.data.id),
        status: 'pending',
        pix: { copyPaste, qrCodeBase64: str(td.qr_code_base64), expiresAt: str(r.data.date_of_expiration) },
        checkoutUrl: str(td.ticket_url),
        providerData: { mp_payment_id: String(r.data.id) },
      }
    }

    // Cartão, boleto e "auto": Checkout Pro (o hóspede escolhe/preenche no Mercado Pago).
    const excluded =
      req.method === 'card'
        ? ['ticket', 'bank_transfer', 'atm']
        : req.method === 'boleto'
          ? ['credit_card', 'debit_card', 'prepaid_card', 'bank_transfer']
          : []
    const pref: Json = {
      items: [
        {
          id: req.paymentId,
          title: req.description.slice(0, 250),
          quantity: 1,
          unit_price: Math.round(req.amount * 100) / 100,
          currency_id: 'BRL',
        },
      ],
      payer: { name: req.customer.name || undefined, email: req.customer.email || undefined },
      external_reference: req.paymentId,
      notification_url: notificationUrl,
      payment_methods: { excluded_payment_types: excluded.map((id) => ({ id })), installments: 12 },
      expires: true,
      expiration_date_from: mpDate(new Date()),
      expiration_date_to: mpDate(req.expiresAt),
    }
    if (req.successUrl) {
      pref.back_urls = { success: req.successUrl, pending: req.successUrl, failure: req.successUrl }
      pref.auto_return = 'approved'
    }
    const r = await httpJson(`${BASE}/checkout/preferences`, {
      method: 'POST',
      headers: headers(ctx, `mobius-${req.paymentId}`),
      body: JSON.stringify(pref),
    })
    const url = isSandbox(ctx) ? str(r.data.sandbox_init_point) ?? str(r.data.init_point) : str(r.data.init_point)
    if (!r.ok || !str(r.data.id) || !url) {
      return { ok: false, code: 'provider_error', error: providerErrorMessage(r, 'O Mercado Pago recusou o link de pagamento.') }
    }
    return {
      ok: true,
      externalId: String(r.data.id),
      status: 'pending',
      checkoutUrl: url,
      boletoUrl: req.method === 'boleto' ? url : undefined,
      providerData: { preference_id: String(r.data.id) },
    }
  },

  async getStatus(ctx, externalId, pd, paymentId) {
    const found = await findPaymentId(ctx, externalId, pd, paymentId)
    if ('error' in found && found.error) return { ok: false, error: found.error }
    if (!found.id) return { ok: true, status: null, raw: 'sem_pagamento' }
    const r = await httpJson(`${BASE}/v1/payments/${encodeURIComponent(found.id)}`, { headers: headers(ctx) })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'Não foi possível consultar o pagamento no Mercado Pago.') }
    return readPayment(r.data, paymentId)
  },

  async capture(ctx, externalId, pd, amount) {
    const id = str(pd.mp_payment_id) ?? externalId
    const r = await httpJson(`${BASE}/v1/payments/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: headers(ctx),
      body: JSON.stringify({ capture: true, transaction_amount: amount != null ? Math.round(amount * 100) / 100 : undefined }),
    })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Mercado Pago recusou a captura.') }
    return { ok: true, status: 'paid', amount: num(r.data.transaction_amount) }
  },

  async cancel(ctx, externalId, pd) {
    const paymentIdMp = str(pd.mp_payment_id) ?? (/^\d+$/.test(externalId) ? externalId : undefined)
    if (paymentIdMp) {
      const r = await httpJson(`${BASE}/v1/payments/${encodeURIComponent(paymentIdMp)}`, {
        method: 'PUT',
        headers: headers(ctx),
        body: JSON.stringify({ status: 'cancelled' }),
      })
      if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Mercado Pago recusou o cancelamento.') }
      return { ok: true, status: 'cancelled' }
    }
    // Ainda sem pagamento: expira a preferência para o link parar de aceitar.
    const prefId = str(pd.preference_id) ?? externalId
    const r = await httpJson(`${BASE}/checkout/preferences/${encodeURIComponent(prefId)}`, {
      method: 'PUT',
      headers: headers(ctx),
      body: JSON.stringify({ expires: true, expiration_date_to: mpDate(new Date()) }),
    })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Mercado Pago recusou o cancelamento do link.') }
    return { ok: true, status: 'cancelled' }
  },

  async refund(ctx, externalId, pd, amount) {
    const id = str(pd.mp_payment_id) ?? externalId
    const r = await httpJson(`${BASE}/v1/payments/${encodeURIComponent(id)}/refunds`, {
      method: 'POST',
      headers: headers(ctx, `mobius-refund-${id}-${amount ?? 'total'}-${Date.now()}`),
      body: JSON.stringify(amount != null ? { amount: Math.round(amount * 100) / 100 } : {}),
    })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Mercado Pago recusou o estorno.') }
    return { ok: true, amount: num(r.data.amount) ?? amount }
  },

  parseWebhook({ body, query, headers: h }) {
    const data = obj(body.data)
    const type = str(body.type) ?? query.get('type') ?? query.get('topic') ?? ''
    const externalId = query.get('data.id') ?? str(data.id) ?? query.get('id') ?? undefined
    return {
      relevant: type === 'payment' && !!externalId,
      ref: query.get('ref') ?? undefined,
      externalId,
      eventId: h.get('x-request-id') ?? str(body.id),
      eventType: str(body.action) ?? type,
    }
  },

  verifyWebhook(ctx, { headers: h, query, body }) {
    const secret = ctx.secrets.webhook_secret
    if (!secret) return 'unverified'
    const sig = h.get('x-signature') ?? ''
    const parts = Object.fromEntries(
      sig.split(',').map((kv) => {
        const [k, ...v] = kv.split('=')
        return [k.trim(), v.join('=').trim()]
      }),
    )
    const ts = parts.ts
    const v1 = parts.v1
    if (!ts || !v1) return 'invalid'
    let dataId = query.get('data.id') ?? str(obj(body.data).id) ?? ''
    if (/^[a-z0-9]+$/i.test(dataId)) dataId = dataId.toLowerCase()
    const requestId = h.get('x-request-id')
    let manifest = ''
    if (dataId) manifest += `id:${dataId};`
    if (requestId) manifest += `request-id:${requestId};`
    manifest += `ts:${ts};`
    const expected = createHmac('sha256', secret).update(manifest).digest('hex')
    const a = Buffer.from(expected)
    const b = Buffer.from(v1)
    return a.length === b.length && timingSafeEqual(a, b) ? 'valid' : 'invalid'
  },
}
