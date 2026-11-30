/**
 * Contrato interno dos adapters de pagamento (Asaas, Mercado Pago,
 * Pagar.me). Cada adapter recebe as credenciais do hotel no contexto —
 * nada de variáveis de ambiente globais.
 */
import 'server-only'
import type { PaymentStatus } from '../types'

export type AdapterContext = {
  mode: 'sandbox' | 'live'
  secrets: Record<string, string>
  config: Record<string, unknown>
}

export type AdapterCustomer = { name?: string; email?: string; cpf?: string; phone?: string }

export type AdapterChargeRequest = {
  paymentId: string // payments.id — vai como referência externa no provedor
  amount: number // BRL decimal
  method: 'pix' | 'card' | 'boleto' | 'auto'
  description: string
  customer: AdapterCustomer
  expiresAt: Date
  successUrl?: string
  webhookUrl: string
  authorizeOnly: boolean
  /** Dados de cobranças anteriores do mesmo hóspede (ex.: id do cliente Asaas). */
  hints?: Record<string, unknown>
}

export type AdapterChargeResult =
  | {
      ok: true
      externalId: string
      status: 'pending' | 'authorized' | 'paid'
      pix?: { copyPaste: string; qrCodeBase64?: string; expiresAt?: string }
      checkoutUrl?: string
      boletoUrl?: string
      boletoLine?: string
      providerData?: Record<string, unknown>
    }
  | { ok: false; error: string; code?: 'provider_error' | 'invalid' }

/** Estado normalizado lido do provedor (fonte de verdade para webhooks). */
export type AdapterStatus =
  | {
      ok: true
      /** null = estado intermediário sem efeito (ex.: estorno em andamento). */
      status: PaymentStatus | null
      externalId?: string
      paidAt?: string
      cardBrand?: string
      cardLast4?: string
      installments?: number
      feeAmount?: number
      netAmount?: number
      refundedAmount?: number
      capturedAmount?: number
      paidMethod?: 'pix' | 'card' | 'boleto' | 'debit'
      errorMessage?: string
      providerData?: Record<string, unknown>
      raw?: string // status textual do provedor, para a trilha
    }
  | { ok: false; error: string }

export type AdapterActionResult =
  | { ok: true; status?: PaymentStatus; amount?: number; providerData?: Record<string, unknown> }
  | { ok: false; error: string }

export type WebhookInput = {
  headers: Headers
  rawBody: string
  body: Record<string, unknown>
  query: URLSearchParams
}

/** O que dá para extrair do webhook ANTES de saber o hotel. */
export type WebhookHint = {
  /** payments.id (referência externa que enviamos ao provedor). */
  ref?: string
  /** id do objeto no provedor (pagamento/pedido/cobrança). */
  externalId?: string
  /** id do evento, para deduplicar reentregas. */
  eventId?: string
  eventType?: string
  /** false = evento que não diz respeito a pagamentos (ignorar com 200). */
  relevant: boolean
}

export interface PaymentAdapter {
  id: 'asaas' | 'mercado_pago' | 'pagarme'
  name: string
  supports: { pix: boolean; card: boolean; boleto: boolean; authorizeOnly: boolean }
  createCharge(ctx: AdapterContext, req: AdapterChargeRequest): Promise<AdapterChargeResult>
  getStatus(ctx: AdapterContext, externalId: string, providerData: Record<string, unknown>, paymentId: string): Promise<AdapterStatus>
  capture(ctx: AdapterContext, externalId: string, providerData: Record<string, unknown>, amount?: number): Promise<AdapterActionResult>
  cancel(ctx: AdapterContext, externalId: string, providerData: Record<string, unknown>, status: PaymentStatus): Promise<AdapterActionResult>
  refund(ctx: AdapterContext, externalId: string, providerData: Record<string, unknown>, amount?: number, reason?: string): Promise<AdapterActionResult>
  parseWebhook(input: WebhookInput): WebhookHint
  /**
   * Autentica o webhook com o segredo do hotel, quando configurado.
   * 'unverified' = sem segredo configurado: o handler confia só no estado
   * relido do provedor (getStatus), nunca no corpo recebido.
   */
  verifyWebhook(ctx: AdapterContext, input: WebhookInput, hint: WebhookHint): 'valid' | 'invalid' | 'unverified'
}
