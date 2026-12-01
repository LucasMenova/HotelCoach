/**
 * Asaas (API v3) — Pix, boleto, cartão (fatura/invoiceUrl) e pré-autorização.
 *
 * Docs: https://docs.asaas.com
 *   POST   /customers                          cliente (CPF/CNPJ obrigatório)
 *   POST   /payments                           cobrança (billingType PIX|BOLETO|CREDIT_CARD|UNDEFINED)
 *   GET    /payments/{id}/pixQrCode            { encodedImage, payload, expirationDate }
 *   GET    /payments/{id}/identificationField  linha digitável do boleto
 *   POST   /payments/{id}/captureAuthorizedPayment  captura da pré-autorização
 *   POST   /payments/{id}/refund               estorno (total ou parcial: { value })
 *   DELETE /payments/{id}                      remove cobrança pendente
 * Webhook: header `asaas-access-token` = token configurado no painel.
 */
import 'server-only'
import { timingSafeEqual } from 'node:crypto'
import type { PaymentStatus } from '../types'
import { arr, brDocument, httpJson, num, obj, onlyDigits, providerErrorMessage, spDate, str, type Json } from '../http.server'
import type { AdapterContext, AdapterStatus, PaymentAdapter } from './types'

const USER_AGENT = 'MobiusHotel-PMS/1.0'

function base(ctx: AdapterContext): string {
  return ctx.mode === 'live' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3'
}

function headers(ctx: AdapterContext): Record<string, string> {
  return {
    access_token: ctx.secrets.api_key ?? '',
    'Content-Type': 'application/json',
    'User-Agent': USER_AGENT,
  }
}

function mapStatus(s: string | undefined, deleted: boolean): PaymentStatus | null {
  if (deleted) return 'cancelled'
  switch ((s ?? '').toUpperCase()) {
    case 'PENDING':
    case 'AWAITING_RISK_ANALYSIS':
      return 'pending'
    case 'AUTHORIZED':
      return 'authorized'
    case 'RECEIVED':
    case 'CONFIRMED':
    case 'RECEIVED_IN_CASH':
    case 'DUNNING_RECEIVED':
      return 'paid'
    case 'OVERDUE':
      return 'expired'
    case 'REFUNDED':
      return 'refunded'
    // estorno/chargeback em andamento: sem mudança até concluir
    default:
      return null
  }
}

function paidMethod(billingType: string | undefined): 'pix' | 'card' | 'boleto' | 'debit' | undefined {
  switch ((billingType ?? '').toUpperCase()) {
    case 'PIX':
      return 'pix'
    case 'CREDIT_CARD':
      return 'card'
    case 'DEBIT_CARD':
      return 'debit'
    case 'BOLETO':
      return 'boleto'
    default:
      return undefined
  }
}

async function ensureCustomer(
  ctx: AdapterContext,
  customer: { name?: string; email?: string; cpf?: string; phone?: string },
  hints?: Record<string, unknown>,
): Promise<{ ok: true; id: string } | { ok: false; error: string; code: 'invalid' | 'provider_error' }> {
  const cached = str(hints?.asaas_customer_id)
  if (cached) return { ok: true, id: cached }
  const doc = brDocument(customer.cpf)
  if (!doc) return { ok: false, code: 'invalid', error: 'O Asaas exige CPF ou CNPJ do pagador.' }

  const found = await httpJson(`${base(ctx)}/customers?cpfCnpj=${doc.number}&limit=1`, { headers: headers(ctx) })
  const existing = arr(found.data.data)[0]
  if (found.ok && str(existing?.id)) return { ok: true, id: String(existing.id) }

  const phone = onlyDigits(customer.phone)
  const created = await httpJson(`${base(ctx)}/customers`, {
    method: 'POST',
    headers: headers(ctx),
    body: JSON.stringify({
      name: customer.name || 'Hóspede',
      cpfCnpj: doc.number,
      email: customer.email || undefined,
      mobilePhone: phone ? phone.replace(/^55(?=\d{10,11}$)/, '') : undefined,
      // a comunicação com o hóspede é do hotel (Mobius), não do gateway
      notificationDisabled: true,
    }),
  })
  if (!created.ok || !str(created.data.id)) {
    return { ok: false, code: 'provider_error', error: providerErrorMessage(created, 'Não foi possível cadastrar o pagador no Asaas.') }
  }
  return { ok: true, id: String(created.data.id) }
}

function readStatus(p: Json, paymentId: string): AdapterStatus {
  const ref = str(p.externalReference)
  if (ref && ref !== paymentId) return { ok: false, error: 'reference_mismatch' }
  const value = num(p.value) ?? 0
  const net = num(p.netValue)
  const card = obj(p.creditCard)
  const status = mapStatus(str(p.status), p.deleted === true)
  const refunds = arr(p.refunds).filter((r) => (str(r.status) ?? '').toUpperCase() !== 'CANCELLED')
  const refunded = status === 'refunded' ? value : refunds.reduce((s, r) => s + (num(r.value) ?? 0), 0)
  // O Asaas devolve só a data (AAAA-MM-DD): sem hora, vale o instante da confirmação.
  const paidDate = str(p.confirmedDate) || str(p.clientPaymentDate) || str(p.paymentDate)
  return {
    ok: true,
    status,
    externalId: str(p.id),
    paidAt: paidDate && !/^\d{4}-\d{2}-\d{2}$/.test(paidDate) ? paidDate : undefined,
    cardBrand: str(card.creditCardBrand)?.toLowerCase(),
    cardLast4: str(card.creditCardNumber)?.slice(-4),
    installments: num(p.installmentCount),
    feeAmount: net != null && value ? Math.round((value - net) * 100) / 100 : undefined,
    netAmount: net,
    refundedAmount: refunded > 0 ? refunded : undefined,
    paidMethod: paidMethod(str(p.billingType)),
    raw: str(p.status),
  }
}

export const asaasAdapter: PaymentAdapter = {
  id: 'asaas',
  name: 'Asaas',
  supports: { pix: true, card: true, boleto: true, authorizeOnly: true },

  async createCharge(ctx, req) {
    const cust = await ensureCustomer(ctx, req.customer, req.hints)
    if (!cust.ok) return cust

    const billingType =
      req.method === 'pix' ? 'PIX' : req.method === 'boleto' ? 'BOLETO' : req.method === 'card' ? 'CREDIT_CARD' : 'UNDEFINED'
    const body: Json = {
      customer: cust.id,
      billingType,
      value: Math.round(req.amount * 100) / 100,
      dueDate: spDate(req.expiresAt),
      description: req.description.slice(0, 500),
      externalReference: req.paymentId,
    }
    if (req.authorizeOnly) body.authorizeOnly = true
    if (req.successUrl) body.callback = { successUrl: req.successUrl, autoRedirect: true }

    const r = await httpJson(`${base(ctx)}/payments`, { method: 'POST', headers: headers(ctx), body: JSON.stringify(body) })
    if (!r.ok || !str(r.data.id)) {
      return { ok: false, code: 'provider_error', error: providerErrorMessage(r, 'O Asaas recusou a cobrança.') }
    }
    const id = String(r.data.id)
    const status = mapStatus(str(r.data.status), false)
    const result = {
      ok: true as const,
      externalId: id,
      status: (status === 'paid' || status === 'authorized' ? status : 'pending') as 'pending' | 'authorized' | 'paid',
      checkoutUrl: str(r.data.invoiceUrl),
      boletoUrl: undefined as string | undefined,
      boletoLine: undefined as string | undefined,
      pix: undefined as { copyPaste: string; qrCodeBase64?: string; expiresAt?: string } | undefined,
      providerData: { asaas_customer_id: cust.id, invoice_url: str(r.data.invoiceUrl) } as Record<string, unknown>,
    }

    if (req.method === 'pix') {
      const qr = await httpJson(`${base(ctx)}/payments/${id}/pixQrCode`, { headers: headers(ctx) })
      const payload = str(qr.data.payload)
      if (qr.ok && payload) {
        result.pix = {
          copyPaste: payload,
          qrCodeBase64: str(qr.data.encodedImage),
          expiresAt: str(qr.data.expirationDate),
        }
      }
    }
    if (req.method === 'boleto') {
      result.boletoUrl = str(r.data.bankSlipUrl)
      const line = await httpJson(`${base(ctx)}/payments/${id}/identificationField`, { headers: headers(ctx) })
      if (line.ok) result.boletoLine = str(line.data.identificationField)
    }
    return result
  },

  async getStatus(ctx, externalId, _pd, paymentId) {
    const r = await httpJson(`${base(ctx)}/payments/${encodeURIComponent(externalId)}`, { headers: headers(ctx) })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'Não foi possível consultar a cobrança no Asaas.') }
    return readStatus(r.data, paymentId)
  },

  async capture(ctx, externalId) {
    // A captura do Asaas é sempre do valor autorizado integral.
    const r = await httpJson(`${base(ctx)}/payments/${encodeURIComponent(externalId)}/captureAuthorizedPayment`, {
      method: 'POST',
      headers: headers(ctx),
    })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Asaas recusou a captura.') }
    return { ok: true, status: 'paid', amount: num(r.data.value) }
  },

  async cancel(ctx, externalId, _pd, status) {
    if (status === 'authorized') {
      // Pré-autorização: liberar o valor = estornar (docs Asaas).
      const r = await httpJson(`${base(ctx)}/payments/${encodeURIComponent(externalId)}/refund`, {
        method: 'POST',
        headers: headers(ctx),
        body: JSON.stringify({ description: 'Caução liberada' }),
      })
      if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Asaas recusou a liberação da caução.') }
      return { ok: true, status: 'cancelled' }
    }
    const r = await httpJson(`${base(ctx)}/payments/${encodeURIComponent(externalId)}`, {
      method: 'DELETE',
      headers: headers(ctx),
    })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Asaas recusou o cancelamento.') }
    return { ok: true, status: 'cancelled' }
  },

  async refund(ctx, externalId, _pd, amount, reason) {
    const r = await httpJson(`${base(ctx)}/payments/${encodeURIComponent(externalId)}/refund`, {
      method: 'POST',
      headers: headers(ctx),
      body: JSON.stringify({
        value: amount != null ? Math.round(amount * 100) / 100 : undefined,
        description: reason?.slice(0, 500) || undefined,
      }),
    })
    if (!r.ok) return { ok: false, error: providerErrorMessage(r, 'O Asaas recusou o estorno.') }
    return { ok: true, amount }
  },

  parseWebhook({ body }) {
    const event = str(body.event) ?? ''
    const payment = obj(body.payment)
    return {
      relevant: event.startsWith('PAYMENT_') && !!str(payment.id),
      ref: str(payment.externalReference),
      externalId: str(payment.id),
      eventId: str(body.id),
      eventType: event,
    }
  },

  verifyWebhook(ctx, { headers: h }) {
    const expected = ctx.secrets.webhook_token
    if (!expected) return 'unverified'
    const got = h.get('asaas-access-token') ?? ''
    const a = Buffer.from(got)
    const b = Buffer.from(expected)
    return a.length === b.length && timingSafeEqual(a, b) ? 'valid' : 'invalid'
  },
}
