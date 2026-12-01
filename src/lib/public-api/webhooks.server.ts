/**
 * Despacho de webhooks de saída — SOMENTE servidor.
 *
 * Cada entrega é um POST JSON assinado:
 *   X-Mobius-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<corpo>")>
 *   X-Mobius-Event, X-Mobius-Delivery, X-Mobius-Event-Id
 * 2xx = entregue. Qualquer outro status, timeout ou erro de rede vira nova
 * tentativa com backoff exponencial (calculado em webhook_delivery_report).
 *
 * Proteção contra SSRF: só https, sem credenciais na URL, sem redirect,
 * e todos os IPs resolvidos precisam ser públicos.
 */
import 'server-only'
import { createHmac } from 'crypto'
import { lookup } from 'dns/promises'
import { isIP } from 'net'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SIGNATURE_HEADER, WEBHOOK_TIMEOUT_MS } from './catalog'

export type ClaimedDelivery = {
  id: string
  endpoint_id: string
  url: string
  secret: string
  event_type: string
  payload: Record<string, unknown>
  attempt: number
  max_attempts: number
  is_test: boolean
}

export type DeliveryOutcome = {
  id: string
  ok: boolean
  status: 'succeeded' | 'retrying' | 'failed' | 'unknown'
  http_status: number | null
  duration_ms: number
  error: string | null
  next_retry_at: string | null
}

export function signPayload(secret: string, body: string, timestamp: number): string {
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex')
  return `t=${timestamp},v1=${v1}`
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, oct) => (acc << 8) + Number(oct), 0) >>> 0
}

function inV4(ip: string, cidr: string): boolean {
  const [base, bits] = cidr.split('/')
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask)
}

const PRIVATE_V4 = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.0.2.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24',
  '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
]

export function isPrivateAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) return PRIVATE_V4.some((c) => inV4(address, c))
  if (kind === 6) {
    const a = address.toLowerCase()
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a)
    if (mapped) return isPrivateAddress(mapped[1])
    return (
      a === '::' || a === '::1' || a.startsWith('fc') || a.startsWith('fd') || a.startsWith('fe8') ||
      a.startsWith('fe9') || a.startsWith('fea') || a.startsWith('feb') || a.startsWith('ff') ||
      a.startsWith('64:ff9b:') || a.startsWith('2001:db8')
    )
  }
  return true
}

/** Lança Error(código) se a URL não pode receber entregas. */
export async function assertDeliverableUrl(raw: string): Promise<void> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('invalid_url')
  }
  if (url.protocol !== 'https:') throw new Error('https_required')
  if (url.username || url.password) throw new Error('credentials_in_url')
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host || host === 'localhost' || /\.(localhost|local|internal|lan|home)$/.test(host)) throw new Error('private_host')

  let addresses: string[]
  if (isIP(host)) {
    addresses = [host]
  } else {
    try {
      addresses = (await lookup(host, { all: true, verbatim: true })).map((a) => a.address)
    } catch {
      throw new Error('dns_lookup_failed')
    }
  }
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error('private_address')
}

async function readCapped(res: Response, max = 4096): Promise<string> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < max) {
      const { done, value } = await reader.read()
      if (done || !value) break
      chunks.push(value)
      size += value.byteLength
    }
  } finally {
    reader.cancel().catch(() => {})
  }
  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)))
  return buf.subarray(0, max).toString('utf8')
}

const ERROR_LABEL: Record<string, string> = {
  invalid_url: 'URL inválida',
  https_required: 'URL precisa ser https',
  credentials_in_url: 'URL com credenciais não é aceita',
  private_host: 'Host interno não é aceito',
  private_address: 'Host resolve para endereço interno',
  dns_lookup_failed: 'Host não encontrado (DNS)',
}

export async function deliverOne(svc: SupabaseClient, d: ClaimedDelivery): Promise<DeliveryOutcome> {
  const started = Date.now()
  let httpStatus: number | null = null
  let responseBody: string | null = null
  let error: string | null = null
  let ok = false

  try {
    await assertDeliverableUrl(d.url)
    const body = JSON.stringify(d.payload)
    const timestamp = Math.floor(Date.now() / 1000)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS)
    try {
      const res = await fetch(d.url, {
        method: 'POST',
        redirect: 'manual',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'User-Agent': 'MobiusHotel-Webhooks/1.0',
          [SIGNATURE_HEADER]: signPayload(d.secret, body, timestamp),
          'X-Mobius-Event': d.event_type,
          'X-Mobius-Event-Id': String(d.payload.id ?? ''),
          'X-Mobius-Delivery': d.id,
          'X-Mobius-Attempt': String(d.attempt),
        },
        body,
      })
      httpStatus = res.status
      responseBody = await readCapped(res)
      ok = res.status >= 200 && res.status < 300
      if (!ok) error = res.status >= 300 && res.status < 400 ? `Redirecionamento ${res.status} não é seguido` : `HTTP ${res.status}`
    } finally {
      clearTimeout(timer)
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (e instanceof Error && e.name === 'AbortError') error = `timeout após ${WEBHOOK_TIMEOUT_MS / 1000}s`
    else error = ERROR_LABEL[msg] ?? `Falha de rede: ${msg.slice(0, 160)}`
  }

  const duration = Date.now() - started
  const { data, error: rpcErr } = await svc.rpc('webhook_delivery_report', {
    p_delivery_id: d.id,
    p_success: ok,
    p_status_code: httpStatus,
    p_response_body: responseBody,
    p_error: error,
    p_duration_ms: duration,
  })
  if (rpcErr) console.error('[webhooks] report failed:', rpcErr.message)
  const report = (data ?? {}) as { status?: DeliveryOutcome['status']; next_retry_at?: string | null }

  return {
    id: d.id,
    ok,
    status: report.status ?? 'unknown',
    http_status: httpStatus,
    duration_ms: duration,
    error,
    next_retry_at: report.next_retry_at ?? null,
  }
}

/** Reivindica e entrega um lote (ou uma entrega específica). */
export async function dispatchWebhooks(
  svc: SupabaseClient,
  opts: { limit?: number; deliveryId?: string | null; concurrency?: number } = {},
): Promise<{ claimed: number; succeeded: number; retrying: number; failed: number; results: DeliveryOutcome[] }> {
  const { data, error } = await svc.rpc('webhook_claim_batch', {
    p_limit: opts.limit ?? 40,
    p_delivery_id: opts.deliveryId ?? null,
  })
  if (error) throw new Error(`claim_failed: ${error.message}`)
  const queue = [...((data ?? []) as ClaimedDelivery[])]
  const results: DeliveryOutcome[] = []
  const workers = Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 8, queue.length)) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      results.push(await deliverOne(svc, next))
    }
  })
  await Promise.all(workers)
  return {
    claimed: results.length,
    succeeded: results.filter((r) => r.status === 'succeeded').length,
    retrying: results.filter((r) => r.status === 'retrying').length,
    failed: results.filter((r) => r.status === 'failed').length,
    results,
  }
}
