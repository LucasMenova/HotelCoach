/**
 * CONTRATO de cobrança por hotel — usado por folio, portal do hóspede,
 * motor de reservas, quiosque e check-out. SOMENTE servidor.
 *
 * Implementação: agente de Pagamentos (substitui o corpo de createCharge,
 * mantendo assinatura e tipos). Credenciais vêm de property_integrations
 * (kind = 'payments') via getPropertyIntegration().
 */
import 'server-only'

export type ChargeMethod = 'pix' | 'card' | 'boleto' | 'auto'

export type ChargeInput = {
  amount: number // BRL, decimal (ex.: 412.5)
  method: ChargeMethod
  description: string
  customer?: { name?: string; email?: string; cpf?: string; phone?: string }
  /** A que a cobrança se refere — usado para conciliar no webhook. */
  reference: { type: 'folio' | 'booking' | 'upsell' | 'checkout' | 'deposit'; id: string }
  folioId?: string
  expiresInMinutes?: number
  successUrl?: string
  /** Pré-autorização (caução): reserva o valor no cartão sem capturar. */
  authorizeOnly?: boolean
}

export type ChargeResult =
  | {
      ok: true
      paymentId: string // payments.id
      status: 'pending' | 'authorized' | 'paid'
      pix?: { copyPaste: string; qrCodeBase64?: string; expiresAt?: string }
      checkoutUrl?: string
      boletoUrl?: string
      simulated: boolean // true = sem credenciais, cobrança de demonstração
    }
  | { ok: false; error: string; code?: 'not_configured' | 'provider_error' | 'invalid' }

export async function createCharge(propertyId: string, input: ChargeInput): Promise<ChargeResult> {
  void propertyId
  void input
  return { ok: false, error: 'Pagamentos ainda não implementados.', code: 'not_configured' }
}
