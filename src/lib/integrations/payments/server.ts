/**
 * CONTRATO de cobrança por hotel — usado por folio, portal do hóspede,
 * motor de reservas, quiosque e check-out. SOMENTE servidor.
 *
 * Credenciais vêm de property_integrations (kind = 'payments') via
 * getPropertyIntegration(). Sem credenciais, a cobrança é criada em modo
 * demonstração (simulated = true, provider = 'simulated'): Pix fictício
 * com "SIMULADO" e link de checkout de demonstração; o gerente confirma
 * manualmente em /manager/payments.
 *
 * Banco (migration 109): payment_charge_open abre a linha, payment_apply
 * aplica o estado do provedor (máquina de estados + lançamento no folio +
 * trilha em payment_events). Ambos só com service role.
 */
import 'server-only'
import { getServiceClient } from '@/lib/supabase'
import { appUrl } from '@/lib/appUrl'
import { getPropertyIntegration, isUsable, type PropertyIntegration } from '../credentials.server'
import { getAdapter } from './providers'
import type { AdapterContext, AdapterStatus, PaymentAdapter, WebhookInput } from './providers/types'
import { simulatedBoletoLine, simulatedExternalId, simulatedPixPayload, simulatedQrPngBase64 } from './simulated'
import { onlyDigits } from './http.server'
import { toPaymentSnapshot, type PaymentSnapshot, type PaymentStatus } from './types'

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

export type { PaymentSnapshot } from './types'

/** Opções internas (rotas autenticadas): quem cobrou e a reserva de origem. */
export type ChargeOptions = {
  actorProfileId?: string | null
  reservationId?: string | null
  /** Parcelas sugeridas (informativo; o hóspede escolhe no checkout). */
  installments?: number
}

export type PaymentActionResult =
  | { ok: true; payment: PaymentSnapshot }
  | { ok: false; error: string; httpStatus?: number }

type PaymentRow = {
  id: string
  property_id: string
  status: PaymentStatus
  method: ChargeMethod | 'cash'
  provider: string | null
  external_id: string | null
  simulated: boolean
  amount: number
  captured_amount: number | null
  refund_amount: number | null
  authorize_only: boolean
  provider_data: Record<string, unknown> | null
  [k: string]: unknown
}

const METHODS: ChargeMethod[] = ['pix', 'card', 'boleto', 'auto']
const REFERENCE_TYPES = ['folio', 'booking', 'upsell', 'checkout', 'deposit'] as const

function defaultExpiryMinutes(method: ChargeMethod, authorizeOnly: boolean): number {
  if (authorizeOnly) return 60 * 24
  if (method === 'pix') return 60 * 24
  if (method === 'boleto') return 60 * 24 * 3
  return 60 * 24 * 3
}

function ctxOf(i: PropertyIntegration): AdapterContext {
  return { mode: i.mode, secrets: i.secrets, config: i.config }
}

function allowedMethods(i: PropertyIntegration): string[] | null {
  const raw = i.config.methods
  if (Array.isArray(raw)) return raw.map(String)
  if (typeof raw === 'string' && raw.trim()) return raw.split(',').map((s) => s.trim())
  return null
}

function webhookUrl(provider: string): string {
  return `${appUrl()}/api/payments/webhook/${provider}`
}

function simulatedCheckoutUrl(paymentId: string): string {
  return `${appUrl()}/api/payments/simulated/${encodeURIComponent(paymentId)}`
}

async function loadRow(paymentId: string): Promise<PaymentRow | null> {
  const svc = getServiceClient()
  const { data } = await svc.from('payments').select('*').eq('id', paymentId).maybeSingle()
  return (data as PaymentRow | null) ?? null
}

type ApplyEvent = {
  type?: string
  source?: 'system' | 'manager' | 'webhook' | 'provider' | 'simulation'
  actor_id?: string | null
  dedupe_key?: string
  payload?: Record<string, unknown>
}

async function apply(paymentId: string, patch: Record<string, unknown>, event: ApplyEvent = {}) {
  const svc = getServiceClient()
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined && v !== null))
  const { data, error } = await svc.rpc('payment_apply', {
    p_payment_id: paymentId,
    p_patch: clean,
    p_event: Object.fromEntries(Object.entries(event).filter(([, v]) => v !== undefined && v !== null)),
  })
  if (error) return { ok: false as const, error: error.message }
  return data as { ok: boolean; status?: PaymentStatus; changed?: boolean; duplicate?: boolean; error?: string }
}

function statusPatch(st: Extract<AdapterStatus, { ok: true }>): Record<string, unknown> {
  return {
    status: st.status ?? undefined,
    external_id: st.externalId,
    paid_at: st.paidAt,
    card_brand: st.cardBrand,
    card_last4: st.cardLast4,
    installments: st.installments,
    fee_amount: st.feeAmount,
    net_amount: st.netAmount,
    refund_amount: st.refundedAmount && st.refundedAmount > 0 ? st.refundedAmount : undefined,
    captured_amount: st.capturedAmount,
    error_message: st.errorMessage,
    provider_data: {
      ...(st.providerData ?? {}),
      ...(st.paidMethod ? { paid_method: st.paidMethod } : {}),
      ...(st.raw ? { provider_status: st.raw } : {}),
      last_synced_at: new Date().toISOString(),
    },
  }
}

async function customerHints(
  propertyId: string,
  adapter: PaymentAdapter,
  mode: 'sandbox' | 'live',
  cpf: string | undefined,
): Promise<Record<string, unknown>> {
  const doc = onlyDigits(cpf)
  if (adapter.id !== 'asaas' || !doc) return {}
  const svc = getServiceClient()
  const { data } = await svc
    .from('payments')
    .select('provider_data')
    .eq('property_id', propertyId)
    .eq('provider', 'asaas')
    .eq('mode', mode)
    .eq('customer_document', doc)
    .not('provider_data->>asaas_customer_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
  const pd = (data?.[0]?.provider_data ?? {}) as Record<string, unknown>
  return pd.asaas_customer_id ? { asaas_customer_id: pd.asaas_customer_id } : {}
}

// ═════════════════════════════════════════════════════════════════════
// createCharge
// ═════════════════════════════════════════════════════════════════════

export async function createCharge(propertyId: string, input: ChargeInput): Promise<ChargeResult> {
  return createChargeFor(propertyId, input)
}

export async function createChargeFor(
  propertyId: string,
  input: ChargeInput,
  opts: ChargeOptions = {},
): Promise<ChargeResult> {
  const amount = Math.round(Number(input.amount) * 100) / 100
  if (!propertyId) return { ok: false, code: 'invalid', error: 'Hotel não informado.' }
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, code: 'invalid', error: 'Valor inválido.' }
  if (!METHODS.includes(input.method)) return { ok: false, code: 'invalid', error: 'Método inválido.' }
  if (!input.reference?.id || !REFERENCE_TYPES.includes(input.reference.type)) {
    return { ok: false, code: 'invalid', error: 'Referência da cobrança inválida.' }
  }
  const authorizeOnly = input.authorizeOnly === true
  let method: ChargeMethod = input.method
  if (authorizeOnly) {
    if (method === 'pix' || method === 'boleto') {
      return { ok: false, code: 'invalid', error: 'Caução só pode ser pré-autorizada no cartão.' }
    }
    method = 'card'
  }
  const description = (input.description || 'Cobrança').trim().slice(0, 500)

  let integration: PropertyIntegration | null = null
  try {
    integration = await getPropertyIntegration(propertyId, 'payments')
  } catch {
    return { ok: false, code: 'not_configured', error: 'Servidor sem acesso ao banco para cobrar.' }
  }
  const usable = isUsable(integration)
  const adapter = usable ? getAdapter(integration!.provider) : null
  if (usable && !adapter) {
    return { ok: false, code: 'not_configured', error: `Provedor ${integration!.provider} ainda não suportado.` }
  }
  if (adapter && integration) {
    const allowed = allowedMethods(integration)
    if (allowed && method !== 'auto' && !allowed.includes(method)) {
      return { ok: false, code: 'invalid', error: 'Método não habilitado para este hotel.' }
    }
    if (authorizeOnly && !adapter.supports.authorizeOnly) {
      return { ok: false, code: 'invalid', error: `${adapter.name} não oferece pré-autorização por link. Use Asaas ou Pagar.me.` }
    }
  }
  const simulated = !adapter
  const expiresAt = new Date(Date.now() + (input.expiresInMinutes ?? defaultExpiryMinutes(method, authorizeOnly)) * 60_000)

  const svc = getServiceClient()
  const { data: opened, error: openErr } = await svc.rpc('payment_charge_open', {
    p_property_id: propertyId,
    p_data: {
      amount,
      method,
      description,
      reference_type: input.reference.type,
      reference_id: input.reference.id,
      folio_id: input.folioId ?? null,
      reservation_id: opts.reservationId ?? null,
      authorize_only: authorizeOnly,
      expires_at: expiresAt.toISOString(),
      simulated,
      provider: simulated ? 'simulated' : adapter!.id,
      mode: integration?.mode ?? 'sandbox',
      created_by: opts.actorProfileId ?? null,
      installments: opts.installments ?? null,
      customer: {
        name: input.customer?.name ?? null,
        email: input.customer?.email ?? null,
        document: input.customer?.cpf ?? null,
        phone: input.customer?.phone ?? null,
      },
    },
  })
  const openRes = opened as { ok: boolean; payment_id?: string; error?: string } | null
  if (openErr || !openRes?.ok || !openRes.payment_id) {
    const code = openRes?.error
    const msg =
      code === 'folio_not_found'
        ? 'Folio não encontrado neste hotel.'
        : code === 'reservation_not_found'
          ? 'Reserva não encontrada neste hotel.'
          : code === 'property_not_found'
            ? 'Hotel não encontrado.'
            : 'Não foi possível registrar a cobrança.'
    return { ok: false, code: 'invalid', error: msg }
  }
  const paymentId = openRes.payment_id

  // ── Modo demonstração ────────────────────────────────────────────────
  if (simulated) {
    const pix =
      method === 'pix' || method === 'auto'
        ? {
            copyPaste: simulatedPixPayload(paymentId, amount),
            qrCodeBase64: simulatedQrPngBase64(paymentId),
            expiresAt: expiresAt.toISOString(),
          }
        : undefined
    const checkoutUrl = method === 'card' || method === 'auto' || method === 'boleto' ? simulatedCheckoutUrl(paymentId) : undefined
    const boletoUrl = method === 'boleto' ? checkoutUrl : undefined
    await apply(
      paymentId,
      {
        external_id: simulatedExternalId(paymentId),
        pix_copy_paste: pix?.copyPaste,
        pix_qr_base64: pix?.qrCodeBase64,
        checkout_url: checkoutUrl,
        boleto_url: boletoUrl,
        boleto_line: method === 'boleto' ? simulatedBoletoLine() : undefined,
        provider_data: { intended_provider: integration?.provider ?? null },
      },
      { type: 'provider_created', source: 'simulation', payload: { simulated: true } },
    )
    return { ok: true, paymentId, status: 'pending', pix, checkoutUrl, boletoUrl, simulated: true }
  }

  // ── Provedor real ────────────────────────────────────────────────────
  const ctx = ctxOf(integration!)
  let res: Awaited<ReturnType<PaymentAdapter['createCharge']>>
  try {
    res = await adapter!.createCharge(ctx, {
      paymentId,
      amount,
      method,
      description,
      customer: input.customer ?? {},
      expiresAt,
      successUrl: input.successUrl,
      webhookUrl: webhookUrl(adapter!.id),
      authorizeOnly,
      hints: await customerHints(propertyId, adapter!, integration!.mode, input.customer?.cpf),
    })
  } catch {
    res = { ok: false, code: 'provider_error', error: 'Falha inesperada ao contatar o provedor.' }
  }

  if (!res.ok) {
    // Falha de criação não é recusa do emissor: fica como cancelada, com o motivo.
    await apply(
      paymentId,
      { status: 'cancelled', error_message: res.error, cancel_reason: 'Falha ao criar no provedor' },
      { type: 'create_failed', source: 'provider', payload: { error: res.error } },
    )
    return { ok: false, code: res.code ?? 'provider_error', error: res.error }
  }

  await apply(
    paymentId,
    {
      status: res.status,
      external_id: res.externalId,
      pix_copy_paste: res.pix?.copyPaste,
      pix_qr_base64: res.pix?.qrCodeBase64,
      expires_at: res.pix?.expiresAt,
      checkout_url: res.checkoutUrl,
      boleto_url: res.boletoUrl,
      boleto_line: res.boletoLine,
      provider_data: res.providerData ?? {},
    },
    { type: 'provider_created', source: 'provider', payload: { provider: adapter!.id, mode: integration!.mode } },
  )

  return {
    ok: true,
    paymentId,
    status: res.status,
    pix: res.pix,
    checkoutUrl: res.checkoutUrl,
    boletoUrl: res.boletoUrl,
    simulated: false,
  }
}

// ═════════════════════════════════════════════════════════════════════
// Leitura e sincronização
// ═════════════════════════════════════════════════════════════════════

export async function getPaymentSnapshot(paymentId: string): Promise<PaymentSnapshot | null> {
  const row = await loadRow(paymentId)
  return row ? toPaymentSnapshot(row) : null
}

async function integrationFor(row: PaymentRow): Promise<{ adapter: PaymentAdapter; ctx: AdapterContext } | null> {
  if (row.simulated) return null
  const adapter = getAdapter(row.provider)
  if (!adapter) return null
  const integration = await getPropertyIntegration(row.property_id, 'payments')
  if (!isUsable(integration) || getAdapter(integration.provider)?.id !== adapter.id) return null
  return { adapter, ctx: ctxOf(integration) }
}

/**
 * Relê o estado no provedor e aplica (útil para polling da tela de
 * cobrança e para "Atualizar" no detalhe). Simuladas não mudam.
 */
export async function refreshPayment(paymentId: string, opts: { force?: boolean } = {}): Promise<PaymentActionResult> {
  const row = await loadRow(paymentId)
  if (!row) return { ok: false, error: 'Cobrança não encontrada.', httpStatus: 404 }
  const syncable = opts.force || ['pending', 'authorized', 'paid', 'partially_refunded', 'expired'].includes(row.status)
  if (!row.simulated && row.external_id && syncable) {
    const conn = await integrationFor(row)
    if (conn) {
      const st = await conn.adapter.getStatus(conn.ctx, row.external_id, row.provider_data ?? {}, row.id)
      if (st.ok) {
        await apply(row.id, statusPatch(st), { source: 'provider' })
      } else if (opts.force) {
        return { ok: false, error: st.error, httpStatus: 502 }
      }
    }
  }
  const fresh = await loadRow(paymentId)
  return fresh ? { ok: true, payment: toPaymentSnapshot(fresh) } : { ok: false, error: 'Cobrança não encontrada.', httpStatus: 404 }
}

// ═════════════════════════════════════════════════════════════════════
// Ações do gerente (as rotas checam o papel via payment_guard antes)
// ═════════════════════════════════════════════════════════════════════

type ActionOpts = { actorProfileId?: string | null }

async function finish(paymentId: string): Promise<PaymentActionResult> {
  const fresh = await loadRow(paymentId)
  return fresh ? { ok: true, payment: toPaymentSnapshot(fresh) } : { ok: false, error: 'Cobrança não encontrada.', httpStatus: 404 }
}

/** Captura uma pré-autorização (caução) — total ou parcial. */
export async function capturePayment(
  paymentId: string,
  opts: ActionOpts & { amount?: number } = {},
): Promise<PaymentActionResult> {
  const row = await loadRow(paymentId)
  if (!row) return { ok: false, error: 'Cobrança não encontrada.', httpStatus: 404 }
  if (row.status !== 'authorized') return { ok: false, error: 'Só cauções autorizadas podem ser capturadas.', httpStatus: 409 }
  const amount = opts.amount != null ? Math.round(Number(opts.amount) * 100) / 100 : Number(row.amount)
  if (!Number.isFinite(amount) || amount <= 0 || amount > Number(row.amount)) {
    return { ok: false, error: 'Valor de captura inválido.', httpStatus: 400 }
  }

  if (!row.simulated) {
    const conn = await integrationFor(row)
    if (!conn || !row.external_id) return { ok: false, error: 'Integração de pagamentos indisponível.', httpStatus: 409 }
    if (conn.adapter.id === 'asaas' && amount < Number(row.amount)) {
      return { ok: false, error: 'O Asaas captura apenas o valor autorizado integral.', httpStatus: 400 }
    }
    const res = await conn.adapter.capture(conn.ctx, row.external_id, row.provider_data ?? {}, amount)
    if (!res.ok) return { ok: false, error: res.error, httpStatus: 502 }
    await apply(
      row.id,
      { status: 'paid', captured_amount: res.amount ?? amount, provider_data: { ...(res.providerData ?? {}), paid_method: 'card' } },
      { type: 'captured', source: 'manager', actor_id: opts.actorProfileId, payload: { amount } },
    )
  } else {
    await apply(
      row.id,
      { status: 'paid', captured_amount: amount, fee_amount: 0, net_amount: amount, provider_data: { paid_method: 'card' } },
      { type: 'captured', source: 'manager', actor_id: opts.actorProfileId, payload: { amount, simulated: true } },
    )
  }
  return finish(row.id)
}

/** Cancela cobrança pendente ou libera caução autorizada. */
export async function cancelPayment(
  paymentId: string,
  opts: ActionOpts & { reason?: string } = {},
): Promise<PaymentActionResult> {
  const row = await loadRow(paymentId)
  if (!row) return { ok: false, error: 'Cobrança não encontrada.', httpStatus: 404 }
  if (row.status !== 'pending' && row.status !== 'authorized') {
    return { ok: false, error: 'Só cobranças pendentes ou cauções autorizadas podem ser canceladas.', httpStatus: 409 }
  }
  const reason = opts.reason?.trim().slice(0, 300) || (row.status === 'authorized' ? 'Caução liberada' : 'Cancelada pelo hotel')

  if (!row.simulated && row.external_id) {
    const conn = await integrationFor(row)
    if (!conn) return { ok: false, error: 'Integração de pagamentos indisponível.', httpStatus: 409 }
    const res = await conn.adapter.cancel(conn.ctx, row.external_id, row.provider_data ?? {}, row.status)
    if (!res.ok) return { ok: false, error: res.error, httpStatus: 502 }
  }
  await apply(
    row.id,
    { status: 'cancelled', cancel_reason: reason },
    { type: row.status === 'authorized' ? 'released' : 'cancelled', source: 'manager', actor_id: opts.actorProfileId, payload: { reason } },
  )
  return finish(row.id)
}

/** Estorno total (sem valor) ou parcial. Lança o estorno no folio. */
export async function refundPayment(
  paymentId: string,
  opts: ActionOpts & { amount?: number; reason?: string } = {},
): Promise<PaymentActionResult> {
  const row = await loadRow(paymentId)
  if (!row) return { ok: false, error: 'Cobrança não encontrada.', httpStatus: 404 }
  if (row.status !== 'paid' && row.status !== 'partially_refunded') {
    return { ok: false, error: 'Só pagamentos confirmados podem ser estornados.', httpStatus: 409 }
  }
  const base = Number(row.captured_amount ?? row.amount)
  const already = Number(row.refund_amount ?? 0)
  const refundable = Math.round((base - already) * 100) / 100
  const amount = opts.amount != null ? Math.round(Number(opts.amount) * 100) / 100 : refundable
  if (!Number.isFinite(amount) || amount <= 0 || amount > refundable + 0.001) {
    return { ok: false, error: `Valor de estorno inválido (máximo ${refundable.toFixed(2)}).`, httpStatus: 400 }
  }
  const reason = opts.reason?.trim().slice(0, 300) || undefined

  if (!row.simulated && row.external_id) {
    const conn = await integrationFor(row)
    if (!conn) return { ok: false, error: 'Integração de pagamentos indisponível.', httpStatus: 409 }
    const partial = amount < refundable || already > 0
    const res = await conn.adapter.refund(conn.ctx, row.external_id, row.provider_data ?? {}, partial ? amount : undefined, reason)
    if (!res.ok) return { ok: false, error: res.error, httpStatus: 502 }
  }
  await apply(
    row.id,
    { refund_amount: Math.round((already + amount) * 100) / 100, refund_reason: reason },
    { type: 'refund', source: 'manager', actor_id: opts.actorProfileId, payload: { amount, reason: reason ?? null } },
  )
  return finish(row.id)
}

// ═════════════════════════════════════════════════════════════════════
// Rede de segurança (cron): webhook perdido / cobrança vencida
// ═════════════════════════════════════════════════════════════════════

export type SyncSummary = { expiredSimulated: number; refreshed: number; changed: number; errors: number }

/**
 * Expira cobranças de demonstração vencidas e relê no provedor as cobranças
 * reais ainda abertas dos últimos 7 dias (caso um webhook não tenha chegado).
 */
export async function syncOpenPayments(limit = 60): Promise<SyncSummary> {
  const svc = getServiceClient()
  const summary: SyncSummary = { expiredSimulated: 0, refreshed: 0, changed: 0, errors: 0 }
  const nowIso = new Date().toISOString()

  const { data: stale } = await svc
    .from('payments')
    .select('id')
    .eq('simulated', true)
    .eq('status', 'pending')
    .lt('expires_at', nowIso)
    .limit(limit)
  for (const r of stale ?? []) {
    const res = await apply(String(r.id), { status: 'expired' }, { type: 'expired', source: 'system', payload: { reason: 'prazo da cobrança de demonstração' } })
    if (res.ok) summary.expiredSimulated++
    else summary.errors++
  }

  const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
  const { data: open } = await svc
    .from('payments')
    .select('id, status')
    .eq('simulated', false)
    .in('status', ['pending', 'authorized'])
    .not('external_id', 'is', null)
    .gte('created_at', since)
    .order('updated_at', { ascending: true })
    .limit(limit)
  for (const r of open ?? []) {
    try {
      const res = await refreshPayment(String(r.id))
      summary.refreshed++
      if (res.ok && res.payment.status !== r.status) summary.changed++
      if (!res.ok) summary.errors++
    } catch {
      summary.errors++
    }
  }
  return summary
}

// ═════════════════════════════════════════════════════════════════════
// Webhooks
// ═════════════════════════════════════════════════════════════════════

export type WebhookResponse = { status: number; body: Record<string, unknown> }

/**
 * Processa o webhook de um provedor. Resolve a cobrança (e o hotel) pela
 * referência externa (payments.id) ou pelo id no provedor, autentica com o
 * segredo do hotel quando configurado e, em todos os casos, aplica o estado
 * RELIDO da API do provedor — nunca o corpo recebido.
 */
export async function handlePaymentWebhook(
  providerId: string,
  req: { headers: Headers; rawBody: string; url: string },
): Promise<WebhookResponse> {
  const adapter = getAdapter(providerId)
  if (!adapter) return { status: 404, body: { ok: false, error: 'unknown_provider' } }

  let body: Record<string, unknown> = {}
  if (req.rawBody.trim()) {
    try {
      const parsed: unknown = JSON.parse(req.rawBody)
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
    } catch {
      return { status: 400, body: { ok: false, error: 'invalid_json' } }
    }
  }
  const input: WebhookInput = { headers: req.headers, rawBody: req.rawBody, body, query: new URL(req.url).searchParams }
  const hint = adapter.parseWebhook(input)
  if (!hint.relevant) return { status: 200, body: { ok: true, ignored: 'irrelevant_event' } }

  let svc: ReturnType<typeof getServiceClient>
  try {
    svc = getServiceClient()
  } catch {
    return { status: 503, body: { ok: false, error: 'not_configured' } }
  }

  const providerNames = adapter.id === 'mercado_pago' ? ['mercado_pago', 'mercadopago'] : [adapter.id]
  let row: PaymentRow | null = null
  if (hint.ref) row = await loadRow(hint.ref)
  if (!row && hint.externalId) {
    const { data } = await svc
      .from('payments')
      .select('*')
      .in('provider', providerNames)
      .eq('external_id', hint.externalId)
      .limit(1)
    row = (data?.[0] as PaymentRow | undefined) ?? null
    if (!row && adapter.id === 'mercado_pago') {
      const { data: byMp } = await svc
        .from('payments')
        .select('*')
        .eq('provider_data->>mp_payment_id', hint.externalId)
        .limit(1)
      row = (byMp?.[0] as PaymentRow | undefined) ?? null
    }
  }
  // 200 para o provedor não reenviar indefinidamente algo que não é nosso.
  if (!row) return { status: 200, body: { ok: true, ignored: 'unknown_payment' } }
  if (row.simulated || !providerNames.includes(row.provider ?? '')) {
    return { status: 200, body: { ok: true, ignored: 'provider_mismatch' } }
  }

  const integration = await getPropertyIntegration(row.property_id, 'payments')
  if (!isUsable(integration) || getAdapter(integration.provider)?.id !== adapter.id) {
    return { status: 200, body: { ok: true, ignored: 'not_configured' } }
  }
  const ctx = ctxOf(integration)
  const verdict = adapter.verifyWebhook(ctx, input, hint)
  if (verdict === 'invalid') return { status: 401, body: { ok: false, error: 'invalid_signature' } }

  const providerData = { ...(row.provider_data ?? {}) }
  if (adapter.id === 'mercado_pago' && hint.externalId) providerData.mp_payment_id = hint.externalId
  const externalId = row.external_id ?? hint.externalId
  if (!externalId) return { status: 200, body: { ok: true, ignored: 'no_external_id' } }

  const st = await adapter.getStatus(ctx, externalId, providerData, row.id)
  if (!st.ok) {
    if (st.error === 'reference_mismatch') return { status: 200, body: { ok: true, ignored: 'reference_mismatch' } }
    return { status: 502, body: { ok: false, error: 'provider_unavailable' } }
  }

  const result = await apply(row.id, statusPatch(st), {
    source: 'webhook',
    type: st.status && st.status !== row.status ? undefined : 'webhook',
    dedupe_key: hint.eventId ? `${adapter.id}:${hint.eventId}:${st.status ?? 'none'}` : undefined,
    payload: { event: hint.eventType ?? null, provider_status: st.raw ?? null, verified: verdict === 'valid' },
  })
  if (!result.ok) return { status: 500, body: { ok: false, error: 'apply_failed' } }
  return { status: 200, body: { ok: true, payment_id: row.id, status: result.status ?? row.status } }
}

/** Detecta o provedor de um webhook enviado à rota legada /api/payments/webhook. */
export function detectWebhookProvider(headers: Headers, rawBody: string, url: string): string | null {
  if (headers.get('asaas-access-token')) return 'asaas'
  const q = new URL(url).searchParams
  if (headers.get('x-signature') || q.get('data.id') || q.get('topic')) return 'mercado_pago'
  try {
    const b = JSON.parse(rawBody) as Record<string, unknown>
    const type = typeof b.type === 'string' ? b.type : ''
    if (typeof b.event === 'string' && b.payment) return 'asaas'
    if (type === 'payment') return 'mercado_pago'
    if (type.startsWith('order.') || type.startsWith('charge.')) return 'pagarme'
  } catch {
    /* corpo não-JSON */
  }
  return null
}
