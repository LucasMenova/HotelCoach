/**
 * Orquestração fiscal por propriedade — SOMENTE servidor.
 *
 *   issueInvoice(id)   → envia a nota preparada (RPC fiscal_invoice_prepare_*)
 *   syncInvoice(id)    → consulta o emissor e atualiza status
 *   cancelInvoice(id)  → cancela no emissor (após fiscal_invoice_request_cancel)
 *   handleFiscalWebhook(provider, payload) → só usa a referência do payload e
 *                         reconsulta o emissor com as credenciais do hotel
 *   getInvoiceDocument(id, kind) → PDF/XML (proxy ou documento de demonstração)
 *
 * Credenciais: property_integrations (kind='fiscal') via getPropertyIntegration.
 * Sem credenciais → emissor simulado (modo demonstração), registrado no banco
 * com simulated=true e provider='simulated'.
 */
import 'server-only'
import { getServiceClient } from '@/lib/supabase'
import { getPropertyIntegration, isUsable, setIntegrationStatus } from '@/lib/integrations/credentials.server'
import type { FiscalInvoiceItem } from './types'
import type { IbsCbsResult } from './reforma'
import {
  type DocumentResult,
  type FiscalProviderAdapter,
  type InvoiceForProvider,
  type IssuerProfile,
  type ProviderCredentials,
  type ProviderResult,
} from './providers/base'
import { focusNfeAdapter } from './providers/focus_nfe'
import { plugnotasAdapter } from './providers/plugnotas'
import { simulatedAdapter } from './providers/simulated'

const ADAPTERS: Record<string, FiscalProviderAdapter> = {
  focus_nfe: focusNfeAdapter,
  plugnotas: plugnotasAdapter,
  plug_notas: plugnotasAdapter,
}

type InvoiceRow = {
  id: string
  property_id: string
  doc_type: 'nfse' | 'nfce'
  status: string
  provider_status: string
  provider: string | null
  simulated: boolean
  external_id: string | null
  provider_ref: string | null
  created_at: string
  description: string | null
  total_amount: number | string
  service_amount: number | string | null
  iss_rate: number | string | null
  iss_amount: number | string | null
  iss_retained: boolean
  customer_name: string | null
  customer_doc_type: 'cpf' | 'cnpj' | 'foreign' | null
  customer_doc_number: string | null
  customer_email: string | null
  customer_phone: string | null
  customer_address: Record<string, string> | null
  items: FiscalInvoiceItem[] | null
  tax_breakdown: Record<string, unknown> | null
  nf_number: string | null
  access_key: string | null
  pdf_url: string | null
  xml_url: string | null
  cancellation_reason: string | null
  nfse_standard?: 'municipal' | 'nacional' | null
  ibs_cbs?: Record<string, unknown> | null
}

type SettingsRow = Record<string, unknown> | null

export type FiscalContext = {
  invoice: InvoiceRow
  forProvider: InvoiceForProvider
  issuer: IssuerProfile
  adapter: FiscalProviderAdapter
  cred: ProviderCredentials
  simulated: boolean
  /** Motivo pelo qual a operação não pode ir ao emissor agora. */
  blocked: string | null
  environment: 'sandbox' | 'live'
}

export type FiscalOutcome = {
  ok: boolean
  invoiceId: string
  status: string
  providerStatus: string
  simulated: boolean
  message?: string
  nfNumber?: string | null
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

function buildIssuer(settings: SettingsRow, config: Record<string, unknown>): IssuerProfile {
  const s = settings ?? {}
  const regime = str(s.tax_regime) ?? 'simples_nacional'
  return {
    cnpj: (str(s.cnpj) ?? str(config.cnpj) ?? '').replace(/\D/g, ''),
    legalName: str(s.legal_name) ?? str(s.trade_name),
    inscricaoMunicipal: str(s.inscricao_municipal) ?? str(config.inscricao_municipal),
    inscricaoEstadual: str(s.inscricao_estadual),
    municipioIbge: str(s.municipio_ibge) ?? str(config.municipio_ibge),
    uf: str(s.uf),
    taxRegime: regime,
    simples: regime === 'simples_nacional' || regime === 'mei',
    regimeEspecial: str(s.regime_especial_tributacao),
    serviceListItem: str(s.service_list_item) ?? str(config.item_lista_servico) ?? '09.01',
    municipalTaxCode: str(s.municipal_tax_code),
    cnae: str(s.cnae),
    issRate: num(s.iss_rate, num(config.aliquota_iss, 5)),
    nfseSeries: str(s.nfse_series) ?? str(config.serie_rps) ?? '1',
    nfceSeries: str(s.nfce_series) ?? '1',
    nfceCfop: str(s.nfce_cfop) ?? '5102',
    nfceIcmsCst: str(s.nfce_icms_cst) ?? (regime === 'simples_nacional' || regime === 'mei' ? '102' : '00'),
    nfceIcmsRate: num(s.nfce_icms_rate, 0),
    nfseStandard: s.nfse_standard === 'nacional' ? 'nacional' : 'municipal',
    codigoTributacaoNacional: str(s.codigo_tributacao_nacional),
    nbsCode: str(s.nbs_code),
    ibsCbsIndOp: str(s.ibscbs_ind_op),
  }
}

function toProviderInvoice(inv: InvoiceRow): InvoiceForProvider {
  const addr = inv.customer_address ?? null
  return {
    id: inv.id,
    ref: inv.provider_ref ?? inv.id,
    docType: inv.doc_type,
    externalId: inv.external_id,
    providerStatus: inv.provider_status,
    createdAt: inv.created_at,
    description: inv.description ?? (inv.doc_type === 'nfse' ? 'Serviços de hospedagem' : 'Consumo'),
    totalAmount: num(inv.total_amount),
    serviceAmount: num(inv.service_amount ?? inv.total_amount),
    issRate: num(inv.iss_rate, 5),
    issAmount: num(inv.iss_amount),
    issRetained: !!inv.iss_retained,
    customer: {
      name: inv.customer_name,
      docType: inv.customer_doc_type,
      docNumber: inv.customer_doc_number,
      email: inv.customer_email,
      phone: inv.customer_phone,
      address: addr
        ? {
            logradouro: addr.logradouro,
            numero: addr.numero,
            complemento: addr.complemento,
            bairro: addr.bairro,
            cidade: addr.cidade,
            codigo_municipio: addr.codigo_municipio,
            uf: addr.uf,
            cep: addr.cep,
          }
        : null,
    },
    items: Array.isArray(inv.items) ? inv.items : [],
    breakdown: inv.tax_breakdown ?? {},
    nfNumber: inv.nf_number,
    accessKey: inv.access_key,
    pdfUrl: inv.pdf_url,
    xmlUrl: inv.xml_url,
    nfseStandard: inv.nfse_standard === 'nacional' ? 'nacional' : 'municipal',
    ibsCbs: inv.ibs_cbs && typeof inv.ibs_cbs === 'object' && 'cbs' in inv.ibs_cbs ? (inv.ibs_cbs as unknown as IbsCbsResult) : null,
  }
}

/**
 * purpose='issue'   → nota ainda não aceita por emissor real (rascunho/erro):
 *                     usa o emissor conectado agora, ou o simulado.
 * purpose='operate' → consulta/cancelamento/documento: usa o emissor que
 *                     efetivamente recebeu a nota.
 */
export async function loadFiscalContext(invoiceId: string, purpose: 'issue' | 'operate' = 'operate'): Promise<FiscalContext | null> {
  const svc = getServiceClient()
  const { data: inv } = await svc.from('fiscal_invoices').select('*').eq('id', invoiceId).maybeSingle()
  if (!inv) return null
  const invoice = inv as InvoiceRow
  const [{ data: settings }, integration] = await Promise.all([
    svc.from('property_fiscal_settings').select('*').eq('property_id', invoice.property_id).maybeSingle(),
    getPropertyIntegration(invoice.property_id, 'fiscal'),
  ])

  const usable = !!integration && isUsable(integration)
  const connected = usable ? ADAPTERS[integration!.provider] : undefined
  const alreadySimulated = invoice.simulated || invoice.provider === 'simulated'
  const notYetAccepted = invoice.status === 'error' || ['draft', 'sending'].includes(invoice.provider_status)
  const sentToReal = !alreadySimulated && !!invoice.provider && !!ADAPTERS[invoice.provider] && !notYetAccepted

  let adapter: FiscalProviderAdapter = simulatedAdapter
  let simulated = true
  let blocked: string | null = null
  if (purpose === 'issue' && notYetAccepted) {
    if (connected) {
      adapter = connected
      simulated = false
    }
  } else if (alreadySimulated) {
    adapter = simulatedAdapter
  } else if (sentToReal) {
    adapter = ADAPTERS[invoice.provider!]
    simulated = false
    if (!usable || ADAPTERS[integration!.provider] !== adapter) {
      blocked = 'As credenciais do emissor desta nota não estão disponíveis. Reconecte em Integrações.'
    }
  } else if (connected) {
    adapter = connected
    simulated = false
  }

  const cred: ProviderCredentials = {
    provider: integration?.provider ?? 'simulated',
    mode: integration?.mode ?? 'sandbox',
    config: integration?.config ?? {},
    secrets: !simulated && usable ? integration!.secrets : {},
  }

  return {
    invoice,
    forProvider: toProviderInvoice(invoice),
    issuer: buildIssuer((settings as SettingsRow) ?? null, integration?.config ?? {}),
    adapter,
    cred,
    simulated,
    blocked,
    environment: integration?.mode ?? 'sandbox',
  }
}

type Patch = Record<string, unknown>

function patchFromResult(ctx: FiscalContext, r: ProviderResult, opts: { countAttempt?: boolean } = {}): { patch: Patch; event: string; message: string } {
  const base: Patch = {
    provider: ctx.simulated ? 'simulated' : ctx.adapter.id,
    environment: ctx.environment,
    simulated: ctx.simulated,
    count_attempt: !!opts.countAttempt,
  }
  const docs: Patch = {
    external_id: r.externalId ?? undefined,
    nf_number: r.nfNumber ?? undefined,
    nf_series: r.nfSeries ?? undefined,
    rps_number: r.rpsNumber ?? undefined,
    verification_code: r.verificationCode ?? undefined,
    access_key: r.accessKey ?? undefined,
    qrcode_url: r.qrcodeUrl ?? undefined,
    public_url: r.publicUrl ?? undefined,
    pdf_url: r.pdfUrl ?? undefined,
    xml_url: r.xmlUrl ?? undefined,
    issued_at: r.issuedAt ?? undefined,
    provider_response: r.raw === undefined ? undefined : sanitize(r.raw),
  }
  const label = ctx.invoice.doc_type === 'nfse' ? 'NFS-e' : 'NFC-e'
  const demo = ctx.simulated ? ' (modo demonstração)' : ''
  switch (r.status) {
    case 'issued':
      return {
        patch: { ...base, ...docs, status: 'issued', provider_status: 'authorized', error_message: null },
        event: 'issued',
        message: `${label} autorizada${demo}${r.nfNumber ? ` · nº ${r.nfNumber}` : ''}`,
      }
    case 'processing':
      return {
        patch: { ...base, ...docs, status: 'queued', provider_status: 'processing', error_message: r.errorMessage ?? null },
        event: 'sent',
        message: r.errorMessage ?? `${label} enviada · aguardando ${ctx.invoice.doc_type === 'nfse' ? 'prefeitura' : 'SEFAZ'}`,
      }
    case 'error':
      return {
        patch: { ...base, ...docs, status: 'error', provider_status: 'rejected', error_message: r.errorMessage ?? 'Rejeitada.' },
        event: 'error',
        message: r.errorMessage ?? `${label} rejeitada`,
      }
    case 'cancelled':
      return {
        patch: { ...base, ...docs, status: 'cancelled', provider_status: 'cancelled', error_message: null },
        event: 'cancelled',
        message: `Cancelamento homologado${demo}`,
      }
    case 'cancel_processing':
      return {
        patch: { ...base, ...docs, status: 'issued', provider_status: 'cancel_processing' },
        event: 'cancel_sent',
        message: 'Cancelamento enviado · aguardando homologação',
      }
    case 'cancel_failed':
      return {
        patch: { ...base, status: 'issued', provider_status: 'authorized', error_message: `Cancelamento recusado: ${r.errorMessage ?? ''}`.trim() },
        event: 'cancel_failed',
        message: `Cancelamento recusado${r.errorMessage ? `: ${r.errorMessage}` : ''}`,
      }
    default:
      return { patch: {}, event: '', message: r.errorMessage ?? '' }
  }
}

/** Remove chaves potencialmente sensíveis e limita o tamanho guardado. */
function sanitize(raw: unknown): unknown {
  try {
    const text = JSON.stringify(raw, (k, v) => (/token|senha|password|secret|api[_-]?key|authorization/i.test(k) ? '[omitido]' : v))
    if (!text) return null
    return text.length > 20000 ? { truncated: true, preview: text.slice(0, 2000) } : JSON.parse(text)
  } catch {
    return null
  }
}

async function apply(invoiceId: string, patch: Patch, event: string | null, message: string | null) {
  const svc = getServiceClient()
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
  const { data, error } = await svc.rpc('fiscal_invoice_apply_result', {
    p_invoice_id: invoiceId,
    p_patch: clean,
    p_event_kind: event || null,
    p_message: message || null,
  })
  if (error) throw new Error(`fiscal_invoice_apply_result: ${error.message}`)
  return data as { ok: boolean; status: string; provider_status: string }
}

function outcome(ctx: FiscalContext, applied: { status: string; provider_status: string } | null, r: ProviderResult, message?: string): FiscalOutcome {
  return {
    ok: r.status !== 'error' && r.status !== 'cancel_failed',
    invoiceId: ctx.invoice.id,
    status: applied?.status ?? ctx.invoice.status,
    providerStatus: applied?.provider_status ?? ctx.invoice.provider_status,
    simulated: ctx.simulated,
    message: message ?? r.errorMessage ?? undefined,
    nfNumber: r.nfNumber ?? ctx.invoice.nf_number,
  }
}

function validateIssuer(ctx: FiscalContext): string | null {
  if (ctx.simulated) return null
  if (ctx.issuer.cnpj.length !== 14) return 'CNPJ do emissor não configurado (Fiscal → Configuração).'
  if (ctx.invoice.doc_type === 'nfse' && !ctx.issuer.municipioIbge) return 'Código IBGE do município não configurado.'
  if (ctx.invoice.doc_type === 'nfce' && !ctx.issuer.inscricaoEstadual) return 'Inscrição estadual não configurada para NFC-e.'
  if (ctx.invoice.doc_type === 'nfse' && ctx.forProvider.nfseStandard === 'nacional') {
    if (!ctx.issuer.codigoTributacaoNacional) return 'Código de tributação nacional não configurado (Fiscal → Configuração → Reforma).'
    if (ctx.forProvider.ibsCbs?.send && !ctx.issuer.ibsCbsIndOp) return 'Indicador de operação (cIndOp) do IBS/CBS não configurado.'
  }
  return null
}

export async function issueInvoice(invoiceId: string): Promise<FiscalOutcome> {
  const ctx = await loadFiscalContext(invoiceId, 'issue')
  if (!ctx) return { ok: false, invoiceId, status: 'error', providerStatus: 'rejected', simulated: false, message: 'Nota não encontrada.' }

  const invalid = validateIssuer(ctx)
  if (invalid) {
    const applied = await apply(invoiceId, { status: 'error', provider_status: 'rejected', error_message: invalid, provider: ctx.adapter.id, simulated: false }, 'error', invalid)
    return { ok: false, invoiceId, status: applied.status, providerStatus: applied.provider_status, simulated: false, message: invalid }
  }

  const result = await ctx.adapter.issue(ctx.forProvider, ctx.issuer, ctx.cred)
  const { patch, event, message } = patchFromResult(ctx, result, { countAttempt: true })
  const applied = await apply(invoiceId, patch, event, message)

  // Primeiro uso real com sucesso confirma a integração.
  if (!ctx.simulated && (result.status === 'issued' || result.status === 'processing')) {
    await setIntegrationStatus(ctx.invoice.property_id, 'fiscal', 'connected', null).catch(() => undefined)
  }
  return outcome(ctx, applied, result, message)
}

export async function syncInvoice(invoiceId: string, opts: { force?: boolean } = {}): Promise<FiscalOutcome> {
  const ctx = await loadFiscalContext(invoiceId)
  if (!ctx) return { ok: false, invoiceId, status: 'error', providerStatus: 'rejected', simulated: false, message: 'Nota não encontrada.' }
  const current = { ok: true, invoiceId, status: ctx.invoice.status, providerStatus: ctx.invoice.provider_status, simulated: ctx.simulated }
  const pending = ['processing', 'cancel_processing', 'sending'].includes(ctx.invoice.provider_status)
  if (!pending && !(opts.force && ctx.invoice.status === 'issued')) return current
  if (ctx.blocked) return { ...current, message: ctx.blocked }

  const result = await ctx.adapter.consult(ctx.forProvider, ctx.issuer, ctx.cred)
  if (result.status === 'unchanged') return { ...current, message: result.errorMessage ?? undefined }
  // Nota autorizada consultada de novo (webhook) só muda se foi cancelada no portal.
  if (ctx.invoice.status === 'issued' && ctx.invoice.provider_status === 'authorized' && result.status !== 'cancelled') return current
  // Durante cancelamento, "autorizada" significa que ainda não cancelou.
  if (ctx.invoice.provider_status === 'cancel_processing' && result.status === 'issued') return current

  const { patch, event, message } = patchFromResult(ctx, result)
  const applied = await apply(invoiceId, patch, event, message)
  return outcome(ctx, applied, result, message)
}

export async function cancelInvoice(invoiceId: string, reason: string): Promise<FiscalOutcome> {
  const ctx = await loadFiscalContext(invoiceId)
  if (!ctx) return { ok: false, invoiceId, status: 'error', providerStatus: 'rejected', simulated: false, message: 'Nota não encontrada.' }
  if (ctx.blocked) {
    const applied = await apply(invoiceId, { provider_status: 'authorized', error_message: ctx.blocked }, 'cancel_failed', ctx.blocked)
    return { ok: false, invoiceId, status: applied.status, providerStatus: applied.provider_status, simulated: false, message: ctx.blocked }
  }
  const result = await ctx.adapter.cancel(ctx.forProvider, ctx.issuer, ctx.cred, reason)
  const { patch, event, message } = patchFromResult(ctx, result)
  const applied = await apply(invoiceId, patch, event, message)
  return outcome(ctx, applied, result, message)
}

export async function getInvoiceDocument(invoiceId: string, kind: 'pdf' | 'xml'): Promise<DocumentResult> {
  const ctx = await loadFiscalContext(invoiceId)
  if (!ctx) return { ok: false, error: 'Nota não encontrada.' }
  if (ctx.invoice.status !== 'issued' && ctx.invoice.status !== 'cancelled') {
    return { ok: false, error: 'Documento disponível após a autorização.' }
  }
  if (ctx.blocked) return { ok: false, error: ctx.blocked }
  return ctx.adapter.fetchDocument(ctx.forProvider, ctx.issuer, ctx.cred, kind)
}

/**
 * Webhook do emissor: o payload nunca é aplicado diretamente. Usamos só a
 * referência para localizar a nota e reconsultamos o emissor autenticado
 * com as credenciais do próprio hotel (fonte da verdade).
 */
export async function handleFiscalWebhook(provider: string, payload: unknown): Promise<{ handled: boolean; invoiceId?: string }> {
  if (!payload || typeof payload !== 'object') return { handled: false }
  const p = payload as Record<string, unknown>
  const docs = Array.isArray(p.documents) ? (p.documents as Record<string, unknown>[]) : []
  const candidates = [p.ref, p.referencia, p.idIntegracao, p.id_integracao, p.id, ...docs.flatMap((d) => [d.idIntegracao, d.id])]
    .filter((v): v is string => typeof v === 'string' && /^[\w.-]{4,120}$/.test(v))
  if (!candidates.length) return { handled: false }

  const svc = getServiceClient()
  const providers = provider === 'plugnotas' ? ['plugnotas', 'plug_notas'] : [provider]
  for (const ref of candidates) {
    const { data } = await svc
      .from('fiscal_invoices')
      .select('id, property_id')
      .in('provider', providers)
      .or(`provider_ref.eq.${ref},external_id.eq.${ref}`)
      .limit(1)
      .maybeSingle()
    if (!data?.id) continue
    await svc.from('fiscal_invoice_events').insert({
      invoice_id: data.id,
      property_id: data.property_id,
      kind: 'webhook',
      message: `Notificação recebida de ${provider === 'plugnotas' ? 'PlugNotas' : 'Focus NFe'}`,
      payload: { ref },
    })
    await syncInvoice(data.id, { force: true })
    return { handled: true, invoiceId: data.id }
  }
  return { handled: false }
}
