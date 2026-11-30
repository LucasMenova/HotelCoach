/**
 * @deprecated Adapter legado por variável de ambiente (PAYMENT_PROVIDER).
 * ==========================================================================
 *
 * Pagamentos agora são POR HOTEL: credenciais em property_integrations
 * (kind = 'payments') e implementação em `./server.ts`:
 *
 *   import { createCharge } from '@/lib/integrations/payments/server'
 *
 * Adapters reais (Asaas, Mercado Pago, Pagar.me v5) em `./providers/`.
 * As rotas /api/payments/charge e /api/payments/webhook já usam o novo
 * fluxo. Este arquivo fica só para compatibilidade de tipos/imports antigos
 * e devolve `not_configured` em todas as operações.
 */

export type ChargeRequest = {
  payment_id: string  // Mobius Hotel payments.id
  property_id: string
  amount: number  // BRL cents? Aqui usamos número decimal mesmo (12.34)
  currency: 'BRL'
  method: 'pix' | 'card' | 'boleto' | 'auto'
  customer_name?: string
  customer_email?: string
  description?: string
  /** URL de retorno após pagamento (cartão) */
  success_url?: string
  /** URL de webhook pra notificar status */
  webhook_url?: string
  /** Validade da cobrança (Pix) */
  expires_at?: string
}

export type ChargeResponse =
  | {
      ok: true
      external_id: string
      status: 'pending' | 'paid'
      pix_qr_code?: string
      pix_copy_paste?: string
      checkout_url?: string
      expires_at?: string
    }
  | { ok: false; error: string; code?: string }

export type PaymentStatusResponse =
  | {
      ok: true
      status: 'pending' | 'paid' | 'failed' | 'refunded' | 'expired'
      paid_at?: string
      card_brand?: string
      card_last4?: string
    }
  | { ok: false; error: string }

export type RefundResponse =
  | { ok: true; refunded_at: string; refund_amount: number }
  | { ok: false; error: string }

export interface PaymentProvider {
  name: string
  charge(req: ChargeRequest): Promise<ChargeResponse>
  getStatus(externalId: string): Promise<PaymentStatusResponse>
  refund(externalId: string, amount?: number): Promise<RefundResponse>
  /** Valida assinatura HMAC do webhook (assinatura raw). Retorna o payload parsed. */
  verifyWebhook(rawBody: string, signature: string | null): { valid: boolean; payload?: unknown }
}

// ─── Stubs ────────────────────────────────────────────────────────────

const stubProvider = (name: string): PaymentProvider => ({
  name,
  async charge() {
    return { ok: false, error: `${name} not configured`, code: 'not_configured' }
  },
  async getStatus() {
    return { ok: false, error: `${name} not configured` }
  },
  async refund() {
    return { ok: false, error: `${name} not configured` }
  },
  verifyWebhook() {
    return { valid: false }
  },
})

const asaasProvider = stubProvider('asaas')
const stripeProvider = stubProvider('stripe')
const mercadoPagoProvider = stubProvider('mercadopago')

// ─── Factory ──────────────────────────────────────────────────────────

/** @deprecated use createCharge de './server'. */
export function getPaymentProvider(): PaymentProvider {
  const p = (process.env.PAYMENT_PROVIDER || 'asaas').toLowerCase()
  switch (p) {
    case 'stripe':       return stripeProvider
    case 'mercadopago':  return mercadoPagoProvider
    case 'asaas':
    default:             return asaasProvider
  }
}

/** @deprecated a configuração é por hotel (property_integrations). */
export const isPaymentConfigured = (): boolean => {
  return !!process.env.PAYMENT_PROVIDER && !!process.env.PAYMENT_API_KEY
}
