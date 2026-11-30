/**
 * Núcleo HTTP da API pública v1 — SOMENTE servidor.
 *
 *   withApi(req, { scope }, handler)
 *     1. Lê `Authorization: Bearer mh_test_…|mh_live_…`, faz SHA-256 e
 *        autentica pela RPC api_key_authenticate (service role). O segredo
 *        nunca é logado nem persistido.
 *     2. Rate limit por chave (janela fixa de 1 minuto, contada no banco).
 *     3. Checa o escopo exigido pela rota.
 *     4. Executa o handler com o property_id DA CHAVE — nunca do cliente.
 *     5. Responde JSON com X-Request-Id, X-RateLimit-* e Cache-Control:
 *        no-store; registra a requisição em api_request_log.
 *
 * Erros seguem um envelope único:
 *   { "error": { "type", "code", "message", "param"?, "request_id" } }
 */
import 'server-only'
import { createHash, randomBytes } from 'crypto'
import { NextResponse, type NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/supabase'
import { API_VERSION, type ApiScope } from './catalog'

export type ApiErrorType =
  | 'invalid_request_error'
  | 'authentication_error'
  | 'permission_error'
  | 'not_found_error'
  | 'conflict_error'
  | 'idempotency_error'
  | 'rate_limit_error'
  | 'api_error'

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public param?: string,
    public headers?: Record<string, string>,
  ) {
    super(message)
  }
}

export type ApiContext = {
  req: NextRequest
  requestId: string
  keyId: string
  propertyId: string
  environment: 'test' | 'live'
  scopes: string[]
  svc: SupabaseClient
}

export type ApiResult = { status?: number; body: unknown; headers?: Record<string, string> }

type AuthRow = {
  ok: boolean
  error?: string
  key_id: string
  property_id: string
  environment: 'test' | 'live'
  scopes: string[]
  rate_limit: number
  hits: number
  window_reset: number
}

const KEY_PATTERN = /^Bearer\s+(mh_(?:test|live)_[A-Za-z0-9]{40})\s*$/

// Falhas de autenticação por IP, em memória (por instância, melhor esforço):
// corta varredura de chaves antes de chegar ao banco.
const AUTH_FAIL_WINDOW_MS = 60_000
const AUTH_FAIL_MAX = 30
const authFailures = new Map<string, { count: number; resetAt: number }>()

function noteAuthFailure(ip: string) {
  const now = Date.now()
  const cur = authFailures.get(ip)
  if (!cur || cur.resetAt <= now) authFailures.set(ip, { count: 1, resetAt: now + AUTH_FAIL_WINDOW_MS })
  else cur.count += 1
  if (authFailures.size > 5000) {
    authFailures.forEach((v, k) => {
      if (v.resetAt <= now) authFailures.delete(k)
    })
  }
}

function authBlocked(ip: string): boolean {
  const cur = authFailures.get(ip)
  return !!cur && cur.resetAt > Date.now() && cur.count >= AUTH_FAIL_MAX
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function clientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim().slice(0, 64)
  return (req.headers.get('x-real-ip') ?? 'unknown').slice(0, 64)
}

function errorType(status: number, code: string): ApiErrorType {
  if (code.startsWith('idempotency')) return 'idempotency_error'
  switch (status) {
    case 400:
    case 413:
    case 415:
    case 422:
      return 'invalid_request_error'
    case 401:
      return 'authentication_error'
    case 403:
      return 'permission_error'
    case 404:
      return 'not_found_error'
    case 409:
      return 'conflict_error'
    case 429:
      return 'rate_limit_error'
    default:
      return 'api_error'
  }
}

export function errorBody(status: number, code: string, message: string, requestId: string, param?: string) {
  return {
    error: {
      type: errorType(status, code),
      code,
      message,
      ...(param ? { param } : {}),
      request_id: requestId,
    },
  }
}

export function newRequestId(): string {
  return `req_${randomBytes(12).toString('hex')}`
}

function baseHeaders(requestId: string): Record<string, string> {
  return {
    'X-Request-Id': requestId,
    'X-Mobius-Api-Version': API_VERSION,
    'Cache-Control': 'no-store',
  }
}

/** Resposta JSON avulsa (rotas sem chave: 404 genérico, openapi). */
export function jsonError(status: number, code: string, message: string, param?: string): NextResponse {
  const requestId = newRequestId()
  return NextResponse.json(errorBody(status, code, message, requestId, param), {
    status,
    headers: baseHeaders(requestId),
  })
}

/** Converte o envelope {ok:false,status,error} das RPCs api_v1_* em ApiError. */
export function unwrapRpc<T = Record<string, unknown>>(data: unknown, error: { message: string } | null): T {
  if (error) {
    console.error('[public-api] rpc error:', error.message)
    throw new ApiError(500, 'internal_error', 'Erro interno. Tente de novo em um momento.')
  }
  const row = data as { ok?: boolean; status?: number; error?: { code: string; message: string; param?: string } } | null
  if (!row) throw new ApiError(500, 'internal_error', 'Erro interno. Tente de novo em um momento.')
  if (row.ok === false) {
    throw new ApiError(row.status ?? 400, row.error?.code ?? 'invalid_request', row.error?.message ?? 'Requisição inválida.', row.error?.param)
  }
  return row as T
}

export async function withApi(
  req: NextRequest,
  opts: { scope: ApiScope },
  handler: (ctx: ApiContext) => Promise<ApiResult>,
): Promise<NextResponse> {
  const started = Date.now()
  const requestId = newRequestId()
  const ip = clientIp(req)
  const headers: Record<string, string> = baseHeaders(requestId)
  let ctx: ApiContext | null = null
  let status = 500
  let errorCode: string | null = null
  let body: unknown

  try {
    if (authBlocked(ip)) {
      throw new ApiError(429, 'too_many_auth_failures', 'Muitas tentativas com chave inválida. Aguarde um minuto.', undefined, {
        'Retry-After': '60',
      })
    }

    const header = req.headers.get('authorization') ?? ''
    const match = KEY_PATTERN.exec(header)
    if (!match) {
      noteAuthFailure(ip)
      throw new ApiError(
        401,
        header ? 'invalid_api_key' : 'missing_api_key',
        header
          ? 'Chave de API inválida. Use Authorization: Bearer mh_test_… ou mh_live_….'
          : 'Envie a chave no header Authorization: Bearer mh_test_… ou mh_live_….',
      )
    }

    const svc = getServiceClient()
    const { data, error } = await svc.rpc('api_key_authenticate', { p_key_hash: sha256Hex(match[1]), p_ip: ip })
    if (error) {
      console.error('[public-api] auth rpc error:', error.message)
      throw new ApiError(500, 'internal_error', 'Erro interno. Tente de novo em um momento.')
    }
    const auth = data as AuthRow
    if (!auth?.ok) {
      noteAuthFailure(ip)
      const code = auth?.error ?? 'invalid_api_key'
      const message =
        code === 'api_key_revoked' ? 'Esta chave foi revogada.' : code === 'api_key_expired' ? 'Esta chave expirou.' : 'Chave de API inválida.'
      throw new ApiError(401, code, message)
    }

    ctx = {
      req,
      requestId,
      keyId: auth.key_id,
      propertyId: auth.property_id,
      environment: auth.environment,
      scopes: auth.scopes ?? [],
      svc,
    }
    headers['X-RateLimit-Limit'] = String(auth.rate_limit)
    headers['X-RateLimit-Remaining'] = String(Math.max(0, auth.rate_limit - auth.hits))
    headers['X-RateLimit-Reset'] = String(auth.window_reset)
    headers['X-Mobius-Environment'] = auth.environment

    if (auth.hits > auth.rate_limit) {
      const retry = Math.max(1, auth.window_reset - Math.floor(Date.now() / 1000))
      throw new ApiError(429, 'rate_limited', `Limite de ${auth.rate_limit} requisições por minuto atingido.`, undefined, {
        'Retry-After': String(retry),
      })
    }

    if (!ctx.scopes.includes(opts.scope)) {
      throw new ApiError(403, 'insufficient_scope', `Esta chave não tem o escopo ${opts.scope}.`)
    }

    const result = await handler(ctx)
    status = result.status ?? 200
    body = result.body
    Object.assign(headers, result.headers ?? {})
  } catch (e) {
    if (e instanceof ApiError) {
      status = e.status
      errorCode = e.code
      body = errorBody(e.status, e.code, e.message, requestId, e.param)
      Object.assign(headers, e.headers ?? {})
    } else {
      console.error('[public-api] unhandled:', e instanceof Error ? e.message : String(e))
      status = 500
      errorCode = 'internal_error'
      body = errorBody(500, 'internal_error', 'Erro interno. Tente de novo em um momento.', requestId)
    }
  }

  if (ctx) {
    const url = new URL(req.url)
    const { error: logErr } = await ctx.svc.rpc('api_request_log_write', {
      p_request_id: requestId,
      p_api_key_id: ctx.keyId,
      p_property_id: ctx.propertyId,
      p_method: req.method,
      p_path: url.pathname,
      p_status: status,
      p_duration_ms: Date.now() - started,
      p_error_code: errorCode,
      p_ip: ip,
      p_user_agent: req.headers.get('user-agent'),
      p_idempotency_key: req.headers.get('idempotency-key'),
    })
    if (logErr) console.error('[public-api] request log failed:', logErr.message)
  }

  return NextResponse.json(body, { status, headers })
}

// ─── Parâmetros ────────────────────────────────────────────────────────

const YMD = /^\d{4}-\d{2}-\d{2}$/

export function ymd(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function parseDate(value: string | null, name: string): string | null {
  if (value == null || value === '') return null
  if (!YMD.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || ymd(new Date(`${value}T00:00:00Z`)) !== value) {
    throw new ApiError(400, 'parameter_invalid', `${name} deve estar no formato AAAA-MM-DD.`, name)
  }
  return value
}

export function parseTimestamp(value: string | null, name: string): string | null {
  if (value == null || value === '') return null
  const t = Date.parse(value)
  if (Number.isNaN(t)) throw new ApiError(400, 'parameter_invalid', `${name} deve ser uma data ISO 8601.`, name)
  return new Date(t).toISOString()
}

export function parseId(value: string | null, name: string): string | null {
  if (value == null || value === '') return null
  if (value.length > 120 || !/^[A-Za-z0-9_.:-]+$/.test(value)) {
    throw new ApiError(400, 'parameter_invalid', `${name} inválido.`, name)
  }
  return value
}

export function parseLimit(value: string | null, fallback: number, max: number): number {
  if (value == null || value === '') return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new ApiError(400, 'parameter_invalid', `limit deve ser um inteiro entre 1 e ${max}.`, 'limit')
  }
  return n
}

export function parseEnumList<T extends string>(value: string | null, allowed: readonly T[], name: string): T[] | null {
  if (value == null || value === '') return null
  const items = value.split(',').map((s) => s.trim()).filter(Boolean)
  const bad = items.find((s) => !allowed.includes(s as T))
  if (bad) throw new ApiError(400, 'parameter_invalid', `${name} aceita: ${allowed.join(', ')}.`, name)
  return items as T[]
}

export function parseEnum<T extends string>(value: string | null, allowed: readonly T[], name: string): T | null {
  const list = parseEnumList(value, allowed, name)
  if (!list) return null
  if (list.length > 1) throw new ApiError(400, 'parameter_invalid', `${name} aceita um único valor.`, name)
  return list[0]
}

/** Intervalo de datas inclusivo, padrão hoje → +30, máximo 92 dias. */
export function parseDateRange(sp: URLSearchParams, defaultDays = 30): { from: string; to: string } {
  const today = ymd(new Date())
  const from = parseDate(sp.get('from'), 'from') ?? today
  const fallbackTo = ymd(new Date(Date.parse(`${from}T00:00:00Z`) + defaultDays * 86_400_000))
  const to = parseDate(sp.get('to'), 'to') ?? fallbackTo
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000
  if (span < 0) throw new ApiError(400, 'parameter_invalid', 'to deve ser igual ou posterior a from.', 'to')
  if (span > 92) throw new ApiError(400, 'date_range_too_large', 'O intervalo máximo é de 92 dias.', 'to')
  return { from, to }
}

// ─── Cursor ────────────────────────────────────────────────────────────
// Opaco para o cliente: base64url de [chave de ordenação, id].

export function encodeCursor(next: { k: string; id: string } | null | undefined): string | null {
  if (!next?.id) return null
  return Buffer.from(JSON.stringify([String(next.k), next.id]), 'utf8').toString('base64url')
}

export function decodeCursor(value: string | null, kind: 'timestamp' | 'text'): { k: string; id: string } | null {
  if (value == null || value === '') return null
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown
    if (!Array.isArray(parsed) || parsed.length !== 2) throw new Error('shape')
    const [k, id] = parsed
    if (typeof k !== 'string' || typeof id !== 'string' || !id || id.length > 200 || k.length > 200) throw new Error('type')
    if (kind === 'timestamp' && Number.isNaN(Date.parse(k))) throw new Error('ts')
    return { k, id }
  } catch {
    throw new ApiError(400, 'invalid_cursor', 'Cursor inválido. Use o next_cursor da resposta anterior.', 'cursor')
  }
}

export function listBody(path: string, rpc: { data?: unknown[]; has_more?: boolean; next?: { k: string; id: string } | null }) {
  return {
    object: 'list',
    url: `/api/v1${path}`,
    data: rpc.data ?? [],
    has_more: !!rpc.has_more,
    next_cursor: rpc.has_more ? encodeCursor(rpc.next) : null,
  }
}

// ─── Corpo de POST ─────────────────────────────────────────────────────

const MAX_BODY_BYTES = 64 * 1024

export async function readJsonBody(req: NextRequest): Promise<{ raw: string; json: Record<string, unknown> }> {
  const type = req.headers.get('content-type') ?? ''
  if (!type.toLowerCase().includes('application/json')) {
    throw new ApiError(415, 'unsupported_media_type', 'Envie Content-Type: application/json.')
  }
  const raw = await req.text()
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
    throw new ApiError(413, 'body_too_large', 'Corpo acima de 64 KB.')
  }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    throw new ApiError(400, 'invalid_json', 'Corpo não é JSON válido.')
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new ApiError(400, 'invalid_body', 'O corpo deve ser um objeto JSON.')
  }
  return { raw, json: json as Record<string, unknown> }
}
