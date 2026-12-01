import 'server-only'
import { asaasAdapter } from './asaas'
import { mercadoPagoAdapter } from './mercadoPago'
import { pagarmeAdapter } from './pagarme'
import type { PaymentAdapter } from './types'

const ADAPTERS: Record<string, PaymentAdapter> = {
  asaas: asaasAdapter,
  mercado_pago: mercadoPagoAdapter,
  mercadopago: mercadoPagoAdapter, // grafia legada (046)
  pagarme: pagarmeAdapter,
}

export function getAdapter(provider: string | null | undefined): PaymentAdapter | null {
  if (!provider) return null
  return ADAPTERS[provider] ?? null
}

export type { PaymentAdapter } from './types'
