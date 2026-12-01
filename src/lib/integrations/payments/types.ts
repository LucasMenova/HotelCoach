/**
 * Tipos e rótulos de pagamento compartilhados entre servidor e UI.
 * Sem segredos e sem 'server-only' — pode ser importado por componentes.
 */

export type PaymentStatus =
  | 'pending'
  | 'authorized'
  | 'paid'
  | 'partially_refunded'
  | 'refunded'
  | 'failed'
  | 'expired'
  | 'cancelled'

export type PaymentMethod = 'pix' | 'card' | 'boleto' | 'auto' | 'cash'

/** Provedores com adapter real (ids do registry de integrações). */
export type PaymentProviderId = 'asaas' | 'mercado_pago' | 'pagarme'

export type PaymentReferenceType = 'folio' | 'booking' | 'upsell' | 'checkout' | 'deposit' | 'manual'

/** Forma pública de uma cobrança (resposta de /api/payments/[id]). */
export type PaymentSnapshot = {
  id: string
  status: PaymentStatus
  method: PaymentMethod
  amount: number
  currency: string
  provider: string | null
  simulated: boolean
  authorizeOnly: boolean
  referenceType: PaymentReferenceType | null
  referenceId: string | null
  folioId: string | null
  reservationId: string | null
  description: string | null
  customerName: string | null
  pix: { copyPaste: string; qrCodeBase64?: string; expiresAt?: string } | null
  checkoutUrl: string | null
  boletoUrl: string | null
  boletoLine: string | null
  expiresAt: string | null
  paidAt: string | null
  authorizedAt: string | null
  capturedAmount: number | null
  refundAmount: number
  cardBrand: string | null
  cardLast4: string | null
  errorMessage: string | null
  createdAt: string
  updatedAt: string
}

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  pending: 'Pendente',
  authorized: 'Autorizado',
  paid: 'Pago',
  partially_refunded: 'Estorno parcial',
  refunded: 'Estornado',
  failed: 'Recusado',
  expired: 'Expirado',
  cancelled: 'Cancelado',
}

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  pix: 'Pix',
  card: 'Cartão',
  boleto: 'Boleto',
  auto: 'Link de pagamento',
  cash: 'Dinheiro',
}

export const PAYMENT_PROVIDER_LABEL: Record<string, string> = {
  asaas: 'Asaas',
  mercado_pago: 'Mercado Pago',
  mercadopago: 'Mercado Pago',
  pagarme: 'Pagar.me',
  stripe: 'Stripe',
  manual: 'Manual',
  simulated: 'Demonstração',
}

export const OPEN_PAYMENT_STATUSES: PaymentStatus[] = ['pending', 'authorized']

export function isOpenStatus(s: PaymentStatus | string | null | undefined): boolean {
  return s === 'pending' || s === 'authorized'
}

export function formatBRL(n: number | string | null | undefined): string {
  const v = Number(n ?? 0)
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })
}

/** Converte uma linha de `payments` (snake_case) na forma pública. */
export function toPaymentSnapshot(row: Record<string, unknown>): PaymentSnapshot {
  const s = (k: string) => (row[k] == null ? null : String(row[k]))
  const n = (k: string) => (row[k] == null ? null : Number(row[k]))
  const copyPaste = s('pix_copy_paste')
  return {
    id: String(row.id),
    status: (s('status') ?? 'pending') as PaymentStatus,
    method: (s('method') ?? 'auto') as PaymentMethod,
    amount: Number(row.amount ?? 0),
    currency: s('currency') ?? 'BRL',
    provider: s('provider'),
    simulated: row.simulated === true,
    authorizeOnly: row.authorize_only === true,
    referenceType: s('reference_type') as PaymentReferenceType | null,
    referenceId: s('reference_id'),
    folioId: s('folio_id'),
    reservationId: s('reservation_id'),
    description: s('description'),
    customerName: s('customer_name'),
    pix: copyPaste
      ? {
          copyPaste,
          qrCodeBase64: s('pix_qr_base64') ?? undefined,
          expiresAt: s('expires_at') ?? undefined,
        }
      : null,
    checkoutUrl: s('checkout_url'),
    boletoUrl: s('boleto_url'),
    boletoLine: s('boleto_line'),
    expiresAt: s('expires_at'),
    paidAt: s('paid_at'),
    authorizedAt: s('authorized_at'),
    capturedAmount: n('captured_amount'),
    refundAmount: Number(row.refund_amount ?? 0),
    cardBrand: s('card_brand'),
    cardLast4: s('card_last4'),
    errorMessage: s('error_message'),
    createdAt: s('created_at') ?? new Date().toISOString(),
    updatedAt: s('updated_at') ?? new Date().toISOString(),
  }
}
