/**
 * Chamadas de cliente para as rotas de pagamento (/api/payments/*) e RPCs
 * do gerente. Usado pelos componentes de src/components/payments.
 */
import { supabase } from '@/lib/supabase'
import type { PaymentSnapshot } from '@/lib/integrations/payments/types'

export type ChargeMethodUI = 'pix' | 'card' | 'boleto' | 'auto'

export type ChargeRequestBody = {
  folio_id?: string
  property_id?: string
  reservation_id?: string
  amount?: number
  method?: ChargeMethodUI
  customer_name?: string
  customer_email?: string
  customer_cpf?: string
  customer_phone?: string
  description?: string
  authorize_only?: boolean
  reference_type?: 'folio' | 'booking' | 'upsell' | 'checkout' | 'deposit'
  reference_id?: string
  expires_in_minutes?: number
}

export type PaymentApiResult = { ok: true; payment: PaymentSnapshot } | { ok: false; error: string }

const FRIENDLY: Record<string, string> = {
  unauthenticated: 'Sessão expirada. Entre de novo.',
  forbidden: 'Sem permissão para cobrar neste hotel.',
  folio_not_found: 'Folio não encontrado.',
  reservation_not_found: 'Reserva não encontrada.',
  invalid_amount: 'Informe o valor da cobrança.',
  missing_reference: 'Escolha o folio ou a reserva.',
  missing_folio_id: 'Escolha o folio ou a reserva.',
}

async function call(url: string, init?: RequestInit): Promise<PaymentApiResult> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
      cache: 'no-store',
    })
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; payment?: PaymentSnapshot; error?: string; message?: string }
    if (!res.ok || !json.ok || !json.payment) {
      const err = json.error ?? ''
      return { ok: false, error: FRIENDLY[err] ?? json.message ?? (err || 'Não foi possível concluir. Tente de novo em um momento.') }
    }
    return { ok: true, payment: json.payment }
  } catch {
    return { ok: false, error: 'Sem conexão com o servidor. Tente de novo em um momento.' }
  }
}

export function requestCharge(body: ChargeRequestBody) {
  return call('/api/payments/charge', { method: 'POST', body: JSON.stringify(body) })
}

export function fetchPayment(id: string, refresh: false | '1' | 'force' = false) {
  return call(`/api/payments/${encodeURIComponent(id)}${refresh ? `?refresh=${refresh}` : ''}`)
}

export function capturePaymentRequest(id: string, amount?: number) {
  return call(`/api/payments/${encodeURIComponent(id)}/capture`, {
    method: 'POST',
    body: JSON.stringify(amount != null ? { amount } : {}),
  })
}

export function cancelPaymentRequest(id: string, reason?: string) {
  return call(`/api/payments/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) })
}

export function refundPaymentRequest(id: string, amount?: number, reason?: string) {
  return call(`/api/payments/${encodeURIComponent(id)}/refund`, {
    method: 'POST',
    body: JSON.stringify({ amount, reason }),
  })
}

const RPC_ERRORS: Record<string, string> = {
  forbidden: 'Apenas gerente ou proprietário pode fazer isso.',
  not_simulated: 'Só cobranças de demonstração podem ser confirmadas manualmente.',
  invalid_state: 'A cobrança já mudou de situação.',
  not_found: 'Cobrança não encontrada.',
}

/** Demonstração: confirma (ou autoriza, se caução) uma cobrança simulada. */
export async function simulatePaid(id: string): Promise<PaymentApiResult> {
  const { data, error } = await supabase.rpc('payment_simulate_paid', { p_payment_id: id })
  const r = data as { ok: boolean; error?: string } | null
  if (error || !r?.ok) return { ok: false, error: RPC_ERRORS[r?.error ?? ''] ?? 'Não foi possível confirmar. Tente de novo.' }
  return fetchPayment(id)
}

export async function reconcilePayment(id: string, reconciled: boolean, note?: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc('payment_reconcile', {
    p_payment_id: id,
    p_reconciled: reconciled,
    p_note: note ?? null,
  })
  const r = data as { ok: boolean; error?: string } | null
  if (error || !r?.ok) return { ok: false, error: RPC_ERRORS[r?.error ?? ''] ?? 'Não foi possível salvar a conferência.' }
  return { ok: true }
}

export type FolioOption = {
  folio_id: string
  reservation_id: string
  balance: number
  confirmation_code: string | null
  guest_name: string | null
  guest_email: string | null
  guest_document: string | null
  guest_phone: string | null
}

export async function loadOpenFolios(propertyId: string): Promise<FolioOption[]> {
  const { data, error } = await supabase.rpc('payment_open_folios', { p_property_id: propertyId })
  if (error || !Array.isArray(data)) return []
  return data as FolioOption[]
}
