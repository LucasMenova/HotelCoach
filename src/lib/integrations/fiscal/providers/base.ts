/**
 * Contrato comum dos emissores fiscais (Focus NFe, PlugNotas, simulado).
 * SOMENTE servidor. O adapter não grava no banco: devolve um ProviderResult
 * e o serviço (service.server.ts) aplica via RPC fiscal_invoice_apply_result.
 */
import 'server-only'
import type { FiscalDocType, FiscalInvoiceItem, FiscalProviderId } from '../types'
import type { IbsCbsResult } from '../reforma'

export type ProviderCredentials = {
  provider: string
  mode: 'sandbox' | 'live'
  config: Record<string, unknown>
  secrets: Record<string, string>
}

/** Emitente: configuração tributária do hotel + config não-secreta da integração. */
export type IssuerProfile = {
  cnpj: string
  legalName: string | null
  inscricaoMunicipal: string | null
  inscricaoEstadual: string | null
  municipioIbge: string | null
  uf: string | null
  taxRegime: string
  simples: boolean
  regimeEspecial: string | null
  serviceListItem: string
  municipalTaxCode: string | null
  cnae: string | null
  issRate: number
  nfseSeries: string
  nfceSeries: string
  nfceCfop: string
  nfceIcmsCst: string
  nfceIcmsRate: number
  /** Padrão da NFS-e do município: 'nacional' = Sefin/ADN (DPS), 'municipal' = ABRASF/prefeitura. */
  nfseStandard: 'municipal' | 'nacional'
  /** cTribNac — 6 dígitos (item LC 116 + subitem + desdobro), ex.: 090101. */
  codigoTributacaoNacional: string | null
  /** cNBS — 9 dígitos. */
  nbsCode: string | null
  /** Indicador de operação do grupo IBSCBS (cIndOp). */
  ibsCbsIndOp: string | null
}

export type CustomerAddress = {
  logradouro?: string
  numero?: string
  complemento?: string
  bairro?: string
  cidade?: string
  codigo_municipio?: string
  uf?: string
  cep?: string
}

export type InvoiceForProvider = {
  id: string
  ref: string
  docType: FiscalDocType
  externalId: string | null
  /** provider_status atual no banco. */
  providerStatus: string
  createdAt: string
  description: string
  totalAmount: number
  serviceAmount: number
  issRate: number
  issAmount: number
  issRetained: boolean
  customer: {
    name: string | null
    docType: 'cpf' | 'cnpj' | 'foreign' | null
    docNumber: string | null
    email: string | null
    phone: string | null
    address: CustomerAddress | null
  }
  items: FiscalInvoiceItem[]
  breakdown: Record<string, unknown>
  nfNumber: string | null
  accessKey: string | null
  pdfUrl: string | null
  xmlUrl: string | null
  /** Padrão com que a NFS-e foi preparada (define o endpoint no emissor). */
  nfseStandard: 'municipal' | 'nacional'
  /** Snapshot IBS/CBS gravado na preparação (fiscal_invoices.ibs_cbs). */
  ibsCbs: IbsCbsResult | null
}

export type ProviderStatus = 'processing' | 'issued' | 'error' | 'cancelled' | 'cancel_processing' | 'cancel_failed' | 'unchanged'

export type ProviderResult = {
  status: ProviderStatus
  externalId?: string | null
  nfNumber?: string | null
  nfSeries?: string | null
  rpsNumber?: string | null
  verificationCode?: string | null
  accessKey?: string | null
  qrcodeUrl?: string | null
  publicUrl?: string | null
  pdfUrl?: string | null
  xmlUrl?: string | null
  issuedAt?: string | null
  errorMessage?: string | null
  /** Resposta do provedor, já sem dados sensíveis. */
  raw?: unknown
}

export type DocumentResult =
  | { ok: true; kind: 'redirect'; url: string }
  | { ok: true; kind: 'body'; body: ArrayBuffer; contentType: string; filename: string }
  | { ok: false; error: string }

export interface FiscalProviderAdapter {
  id: FiscalProviderId
  issue(inv: InvoiceForProvider, issuer: IssuerProfile, cred: ProviderCredentials): Promise<ProviderResult>
  consult(inv: InvoiceForProvider, issuer: IssuerProfile, cred: ProviderCredentials): Promise<ProviderResult>
  cancel(inv: InvoiceForProvider, issuer: IssuerProfile, cred: ProviderCredentials, reason: string): Promise<ProviderResult>
  fetchDocument(
    inv: InvoiceForProvider,
    issuer: IssuerProfile,
    cred: ProviderCredentials,
    kind: 'pdf' | 'xml',
  ): Promise<DocumentResult>
}

// ─── Utilitários HTTP ────────────────────────────────────────────────

const TIMEOUT_MS = 20000

export type HttpResponse = { status: number; json: unknown; text: string; networkError?: string }

export async function http(url: string, init: RequestInit, timeoutMs = TIMEOUT_MS): Promise<HttpResponse> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store' })
    const text = await res.text()
    let json: unknown = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    return { status: res.status, json, text: text.slice(0, 4000) }
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError'
    return { status: 0, json: null, text: '', networkError: aborted ? 'Tempo esgotado ao contatar o emissor.' : 'Falha de rede ao contatar o emissor.' }
  } finally {
    clearTimeout(t)
  }
}

export async function httpBinary(url: string, init: RequestInit, timeoutMs = TIMEOUT_MS) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store' })
    if (!res.ok) return { ok: false as const, status: res.status }
    const body = await res.arrayBuffer()
    return { ok: true as const, body, contentType: res.headers.get('content-type') ?? 'application/octet-stream' }
  } catch {
    return { ok: false as const, status: 0 }
  } finally {
    clearTimeout(t)
  }
}

export function digits(v: string | null | undefined): string {
  return (v ?? '').replace(/\D/g, '')
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/** Data/hora em America/Sao_Paulo com offset fixo -03:00 (sem horário de verão desde 2019). */
export function isoBrasilia(d = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]))
  const hour = p.hour === '24' ? '00' : p.hour
  return `${p.year}-${p.month}-${p.day}T${hour}:${p.minute}:${p.second}-03:00`
}

/** Distribui um valor entre linhas, proporcional ao peso, ajustando o resto na última. */
export function distribute(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (!total || !sum) return weights.map(() => 0)
  const parts = weights.map((w) => round2((total * w) / sum))
  const diff = round2(total - parts.reduce((a, b) => a + b, 0))
  if (parts.length) parts[parts.length - 1] = round2(parts[parts.length - 1] + diff)
  return parts
}

/** Formas de pagamento NFC-e (tabela SEFAZ tPag). */
export function nfcePaymentCode(method: string | null | undefined): string {
  switch (method) {
    case 'cash':
      return '01'
    case 'card_credit':
      return '03'
    case 'card_debit':
      return '04'
    case 'voucher':
      return '10'
    case 'pix':
      return '17'
    case 'bank_transfer':
      return '18'
    default:
      return '99'
  }
}

export type NfcePayment = { code: string; amount: number }

/** Pagamentos da comanda escalados para fechar exatamente no total da NFC-e. */
export function nfcePayments(inv: InvoiceForProvider): NfcePayment[] {
  const raw = Array.isArray(inv.breakdown?.payments) ? (inv.breakdown.payments as { method?: string; amount?: number }[]) : []
  const list = raw.length ? raw : [{ method: 'cash', amount: inv.totalAmount }]
  const amounts = distribute(
    inv.totalAmount,
    list.map((p) => Number(p.amount) || 0),
  )
  return list.map((p, i) => ({ code: nfcePaymentCode(p.method), amount: amounts[i] }))
}

/** Linhas da NFC-e com desconto e (opcional) taxa de serviço rateados. */
export function nfceLines(inv: InvoiceForProvider) {
  const discount = Number(inv.breakdown?.discount ?? 0) || 0
  const includeService = inv.breakdown?.service_charge_included === true
  const service = includeService ? Number(inv.breakdown?.service_charge ?? 0) || 0 : 0
  const weights = inv.items.map((i) => Number(i.total) || 0)
  const discounts = distribute(discount, weights)
  const extras = distribute(service, weights)
  return inv.items.map((item, idx) => ({
    item,
    index: idx + 1,
    gross: round2(Number(item.total) || 0),
    discount: discounts[idx] ?? 0,
    other: extras[idx] ?? 0,
  }))
}

export function errorText(json: unknown, fallback: string): string {
  if (!json || typeof json !== 'object') return fallback
  const j = json as Record<string, unknown>
  if (Array.isArray(j.erros) && j.erros.length) {
    return (j.erros as { mensagem?: string; codigo?: string }[])
      .map((e) => [e.codigo, e.mensagem].filter(Boolean).join(' · '))
      .join(' | ')
  }
  if (typeof j.mensagem === 'string') return j.mensagem
  if (typeof j.mensagem_sefaz === 'string') return j.mensagem_sefaz
  if (j.error && typeof j.error === 'object') {
    const e = j.error as { message?: string; data?: { fields?: Record<string, string> } }
    const fields = e.data?.fields ? Object.entries(e.data.fields).map(([k, v]) => `${k}: ${v}`).join('; ') : ''
    return [e.message, fields].filter(Boolean).join(' — ') || fallback
  }
  if (typeof j.message === 'string') return j.message
  return fallback
}
