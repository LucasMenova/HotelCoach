/**
 * HTTP mínimo para os adapters de pagamento: timeout, JSON tolerante e
 * extração de mensagem de erro dos três provedores. SOMENTE servidor.
 * Nunca registra cabeçalhos (contêm credenciais).
 */
import 'server-only'

export type Json = Record<string, unknown>

export type HttpResult = {
  ok: boolean
  status: number
  data: Json
  text: string
}

const DEFAULT_TIMEOUT_MS = 15000

export async function httpJson(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<HttpResult> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...rest } = init
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...rest, signal: ctrl.signal, cache: 'no-store' })
    const text = await res.text()
    let data: Json = {}
    if (text) {
      try {
        const parsed: unknown = JSON.parse(text)
        data = parsed && typeof parsed === 'object' ? (parsed as Json) : { value: parsed }
      } catch {
        data = {}
      }
    }
    return { ok: res.ok, status: res.status, data, text: text.slice(0, 2000) }
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError'
    return {
      ok: false,
      status: 0,
      data: { message: aborted ? 'Tempo esgotado ao contatar o provedor.' : 'Falha de rede ao contatar o provedor.' },
      text: '',
    }
  } finally {
    clearTimeout(timer)
  }
}

/** Mensagem legível a partir do corpo de erro (Asaas, Mercado Pago, Pagar.me). */
export function providerErrorMessage(r: HttpResult, fallback = 'O provedor recusou a operação.'): string {
  const d = r.data
  // Asaas: { errors: [{ code, description }] }
  if (Array.isArray(d.errors) && d.errors.length) {
    const first = d.errors[0] as Json
    if (typeof first?.description === 'string') return first.description
  }
  // Pagar.me: { message, errors: { campo: [msg] } }
  if (d.errors && typeof d.errors === 'object' && !Array.isArray(d.errors)) {
    const vals = Object.values(d.errors as Record<string, unknown>).flat()
    const msg = vals.find((v) => typeof v === 'string')
    if (typeof msg === 'string') return msg
  }
  // Mercado Pago: { message, cause: [{ description }] }
  if (Array.isArray(d.cause) && d.cause.length) {
    const first = d.cause[0] as Json
    if (typeof first?.description === 'string') return first.description
  }
  if (typeof d.message === 'string' && d.message) return d.message
  if (r.status === 401 || r.status === 403) return 'Credenciais recusadas pelo provedor.'
  if (r.status) return `${fallback} (HTTP ${r.status})`
  return fallback
}

export const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length ? v : typeof v === 'number' ? String(v) : undefined

export const num = (v: unknown): number | undefined => {
  if (v == null || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

export const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})

export const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Json[]) : [])

export function onlyDigits(v: string | undefined | null): string {
  return (v ?? '').replace(/\D/g, '')
}

/** CPF (11) ou CNPJ (14) só com dígitos; senão undefined. */
export function brDocument(v: string | undefined | null): { number: string; type: 'CPF' | 'CNPJ' } | undefined {
  const d = onlyDigits(v)
  if (d.length === 11) return { number: d, type: 'CPF' }
  if (d.length === 14) return { number: d, type: 'CNPJ' }
  return undefined
}

/** Data YYYY-MM-DD no fuso de São Paulo. */
export function spDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}
