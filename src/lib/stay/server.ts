/**
 * Helpers do portal do hóspede — SOMENTE servidor (rotas /api/public/stay).
 *
 * As RPCs stay_* (migration 108) só podem ser executadas pelo service role.
 * Toda rota pública passa por guardToken() (formato + limite de taxa) e
 * chama stayRpc() com o token — cada RPC restringe o escopo à reserva e à
 * propriedade do token.
 */
import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { createCharge, type ChargeResult } from '@/lib/integrations/payments/server'
import { getPropertyIntegration, isUsable } from '@/lib/integrations/credentials.server'
import type { PaymentInfo, PayMethod, StayChargeOutcome } from './types'

/** Tokens gerados pelo banco: base64url de 32 bytes (43 caracteres). */
export const TOKEN_RE = /^[A-Za-z0-9_-]{20,80}$/

// ─── Limite de taxa (best-effort, por instância) ─────────────────────
const buckets = new Map<string, { n: number; reset: number }>()

function rateLimited(key: string, limit: number, windowMs = 60_000): boolean {
  const now = Date.now()
  const b = buckets.get(key)
  if (!b || b.reset < now) {
    buckets.set(key, { n: 1, reset: now + windowMs })
    if (buckets.size > 5000) {
      buckets.forEach((v, k) => {
        if (v.reset < now) buckets.delete(k)
      })
    }
    return false
  }
  b.n += 1
  return b.n > limit
}

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for')
  return (fwd?.split(',')[0] || req.headers.get('x-real-ip') || 'local').trim()
}

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

/** Valida o token e aplica limite de taxa. Retorna a resposta de erro, ou null. */
export function guardToken(req: NextRequest, token: string, kind: 'read' | 'write'): NextResponse | null {
  if (!TOKEN_RE.test(token)) return json({ ok: false, error: 'invalid_token' }, 404)
  const limit = kind === 'read' ? 90 : 15
  if (rateLimited(`${kind}:${clientIp(req)}:${token}`, limit)) {
    return json({ ok: false, error: 'rate_limited' }, 429)
  }
  return null
}

export async function readJson<T extends object>(req: NextRequest): Promise<Partial<T>> {
  try {
    const body = await req.json()
    return body && typeof body === 'object' ? (body as Partial<T>) : {}
  } catch {
    return {}
  }
}

export async function stayRpc<T>(fn: string, args: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  try {
    const { data, error } = await getServiceClient().rpc(fn, args)
    if (error) return { data: null, error: error.message || 'rpc_error' }
    return { data: data as T, error: null }
  } catch (e) {
    console.error(`[stay] ${fn} falhou`, e)
    return { data: null, error: 'service_unavailable' }
  }
}

const NOT_FOUND = new Set(['invalid_token', 'not_found', 'outlet_not_found'])
const GONE = new Set(['expired', 'revoked'])
const INVALID = new Set([
  'invalid_item', 'note_required', 'empty_order', 'too_many_items', 'invalid_schedule',
  'invalid_nps', 'invalid_rating', 'invalid_request',
])

export function errorStatus(code: string): number {
  if (NOT_FOUND.has(code)) return 404
  if (GONE.has(code)) return 410
  if (INVALID.has(code)) return 400
  if (code === 'too_many_requests' || code === 'rate_limited') return 429
  if (code === 'service_unavailable') return 503
  return 409
}

/** Erros levantados com RAISE (ex.: item_unavailable) chegam como mensagem. */
export function rpcErrorCode(message: string): string {
  const known = ['item_unavailable', 'folio_not_open', 'folio_unavailable', 'folio_not_found', 'service_unavailable']
  return known.find((k) => message.includes(k)) ?? 'unavailable'
}

/** Modo de pagamento do hotel: live/sandbox com gateway, demo sem credenciais. */
export async function paymentsMode(propertyId: string): Promise<'live' | 'sandbox' | 'demo'> {
  try {
    const integration = await getPropertyIntegration(propertyId, 'payments')
    if (!isUsable(integration)) return 'demo'
    return integration.mode === 'live' ? 'live' : 'sandbox'
  } catch {
    return 'demo'
  }
}

type Customer = { name?: string | null; email?: string | null; phone?: string | null; cpf?: string | null }

function cleanCustomer(c: Customer | null | undefined) {
  if (!c) return undefined
  const out: { name?: string; email?: string; phone?: string; cpf?: string } = {}
  if (c.name) out.name = c.name
  if (c.email) out.email = c.email
  if (c.phone) out.phone = c.phone
  if (c.cpf) out.cpf = c.cpf
  return out
}

/**
 * Cobra via createCharge (contrato do agente de Pagamentos) e registra o
 * resultado no folio (stay_payment_attach):
 *   ok + simulated      → pagamento de demonstração lançado
 *   ok + paid           → pagamento lançado
 *   ok + pending        → Pix/link guardado; concilia quando payments.status = paid
 *   not_configured      → modo demonstração: pagamento simulado e rotulado
 *   provider_error etc. → falha registrada; valor segue na conta do quarto
 */
export async function chargeAndRecord(args: {
  token: string
  propertyId: string
  refType: 'upsell' | 'checkout'
  refId: string
  amount: number
  method: PayMethod
  description: string
  customer?: Customer | null
  successUrl?: string
}): Promise<StayChargeOutcome> {
  let result: ChargeResult
  try {
    result = await createCharge(args.propertyId, {
      amount: Math.round(args.amount * 100) / 100,
      method: args.method,
      description: args.description.slice(0, 180),
      customer: cleanCustomer(args.customer),
      reference: { type: args.refType, id: args.refId },
      expiresInMinutes: 60,
      successUrl: args.successUrl,
    })
  } catch (e) {
    console.error('[stay] createCharge lançou exceção', e)
    result = { ok: false, error: 'Falha ao contatar o gateway de pagamento.', code: 'provider_error' }
  }

  const attach = async (status: 'pending' | 'paid' | 'simulated' | 'failed', paymentId: string | null, info: PaymentInfo, error: string | null) => {
    const { error: rpcErr } = await stayRpc('stay_payment_attach', {
      p_token: args.token,
      p_ref_type: args.refType,
      p_ref_id: args.refId,
      p_payment_id: paymentId,
      p_status: status,
      p_method: args.method,
      p_info: info,
      p_error: error,
    })
    if (rpcErr) console.error('[stay] stay_payment_attach falhou', args.refType, args.refId, rpcErr)
  }

  if (result.ok) {
    const status = result.simulated ? 'simulated' : result.status === 'paid' ? 'paid' : 'pending'
    const info: PaymentInfo = {}
    if (result.pix) info.pix = result.pix
    if (result.checkoutUrl) info.checkoutUrl = result.checkoutUrl
    if (result.boletoUrl) info.boletoUrl = result.boletoUrl
    await attach(status, result.paymentId, info, null)
    return {
      mode: result.simulated ? 'simulated' : 'live',
      status,
      pix: status === 'pending' ? result.pix : undefined,
      checkoutUrl: status === 'pending' ? result.checkoutUrl : undefined,
    }
  }

  if (result.code === 'not_configured') {
    // Produção sem gateway pode desligar a simulação (STAY_SIMULATED_PAYMENTS=off):
    // a cobrança falha com elegância e o valor segue na conta do quarto.
    if (process.env.STAY_SIMULATED_PAYMENTS === 'off') {
      await attach('failed', null, {}, 'not_configured')
      return { mode: 'error', status: 'failed', error: 'not_configured' }
    }
    await attach('simulated', null, {}, null)
    return { mode: 'demo', status: 'simulated' }
  }

  await attach('failed', null, {}, result.error)
  return { mode: 'error', status: 'failed', error: result.error }
}
