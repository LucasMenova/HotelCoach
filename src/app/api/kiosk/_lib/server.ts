/**
 * Utilitários de servidor das rotas /api/kiosk/* (SOMENTE servidor).
 *
 * O quiosque não tem sessão Supabase: cada chamada traz
 * `Authorization: Bearer <token do dispositivo>`. Guardamos só o sha256 do
 * token (kiosk_devices.token_hash) e resolvemos o dispositivo — e portanto
 * a propriedade — com o service role. Toda RPC de quiosque recebe o id do
 * dispositivo e valida que o atendimento pertence a ele.
 */
import 'server-only'
import { createHash, randomBytes } from 'crypto'
import { NextResponse, type NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/supabase'

export type KioskDevice = { id: string; name: string; location: string | null; property_id: string }

export const DOC_BUCKET = 'kiosk-documents'
export const MAX_IMAGE_BYTES = 6 * 1024 * 1024

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

export function newDeviceToken(): string {
  return `mhk_${randomBytes(32).toString('base64url')}`
}

export function clientIp(req: NextRequest): string | null {
  const fwd = req.headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim() || null
  return req.headers.get('x-real-ip')
}

export const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function serviceClient(): SupabaseClient | null {
  try {
    return getServiceClient()
  } catch {
    return null
  }
}

/** Valida o token do dispositivo e (opcionalmente) que ele pertence ao hotel do slug. */
export async function authDevice(
  req: NextRequest,
  slug: string | null,
): Promise<{ device: KioskDevice; db: SupabaseClient } | { response: NextResponse }> {
  const header = req.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (token.length < 20) return { response: json({ ok: false, error: 'unauthorized' }, 401) }
  const db = serviceClient()
  if (!db) return { response: json({ ok: false, error: 'server_not_configured' }, 503) }
  const { data, error } = await db.rpc('kiosk_device_auth', { p_token_hash: hashToken(token), p_ip: clientIp(req) })
  if (error) return { response: json({ ok: false, error: 'server_error' }, 500) }
  const res = data as { ok: boolean; device?: KioskDevice } | null
  if (!res?.ok || !res.device) return { response: json({ ok: false, error: 'unauthorized' }, 401) }
  if (slug && res.device.property_id !== slug) return { response: json({ ok: false, error: 'wrong_property' }, 403) }
  return { device: res.device, db }
}

const RAISED: Record<string, number> = {
  session_closed: 409,
  session_expired: 409,
  session_not_found: 404,
  device_not_active: 401,
  forbidden: 403,
}

/** Converte erro de RPC (RAISE) em resposta JSON com código estável. */
export function rpcFailure(error: { message?: string } | null) {
  const msg = error?.message ?? ''
  const code = Object.keys(RAISED).find((k) => msg.includes(k))
  if (code) return json({ ok: false, error: code }, RAISED[code])
  return json({ ok: false, error: 'server_error' }, 500)
}

/** Detecta o tipo real da imagem pelos bytes iniciais (não confia no Content-Type). */
export function sniffImage(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png'
  }
  if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp'
  }
  return null
}

/** Upload para o bucket privado (cria o bucket se ainda não existir). */
export async function uploadPrivate(db: SupabaseClient, path: string, bytes: Buffer, contentType: string) {
  const put = () => db.storage.from(DOC_BUCKET).upload(path, bytes, { contentType, upsert: false, cacheControl: '0' })
  let { error } = await put()
  if (error && /not.?found|does not exist/i.test(error.message)) {
    await db.storage.createBucket(DOC_BUCKET, {
      public: false,
      fileSizeLimit: 10 * 1024 * 1024,
      allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    })
    ;({ error } = await put())
  }
  return error
}

type ExpiredDoc = { id: string; property_id: string; bucket: string; path: string }

/** Remove do bucket e marca como purgados os documentos vencidos. */
export async function purgeExpiredDocuments(db: SupabaseClient, propertyId: string | null, limit = 100): Promise<number> {
  const { data } = await db.rpc('kiosk_documents_expired', { p_property_id: propertyId, p_limit: limit })
  return purgeDocuments(db, (data ?? []) as ExpiredDoc[], 'retention')
}

export async function purgeDocuments(db: SupabaseClient, docs: ExpiredDoc[], reason: string): Promise<number> {
  if (!docs.length) return 0
  const byBucket = new Map<string, ExpiredDoc[]>()
  docs.forEach((d) => byBucket.set(d.bucket, [...(byBucket.get(d.bucket) ?? []), d]))
  const done: string[] = []
  for (const [bucket, list] of Array.from(byBucket.entries())) {
    const { error } = await db.storage.from(bucket).remove(list.map((d) => d.path))
    // Objeto já inexistente não é erro para a purga.
    if (!error || /not.?found/i.test(error.message)) done.push(...list.map((d) => d.id))
  }
  if (!done.length) return 0
  const { data } = await db.rpc('kiosk_documents_mark_purged', { p_ids: done, p_reason: reason })
  return typeof data === 'number' ? data : done.length
}

/** "2026-12-03" + "12:00" no fuso do hotel → Date (UTC). */
export function zonedDateTime(date: string, time: string, timeZone: string): Date {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  let tz = timeZone
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
  } catch {
    tz = 'America/Sao_Paulo'
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(guess))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
  return new Date(guess - (asUtc - guess))
}

// ─── Pix de demonstração ────────────────────────────────────────────────
// BR Code (EMV) bem-formado com chave aleatória inexistente (UUID zerado):
// qualquer app de banco recusa ("chave não encontrada"). Serve só para o
// fluxo de demonstração sem gateway.

function emv(id: string, value: string): string {
  return id + String(value.length).padStart(2, '0') + value
}

function crc16(payload: string): string {
  let crc = 0xffff
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

const ascii = (s: string, max: number) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().slice(0, max).trim() || 'HOTEL'

export function demoPixPayload(amount: number, txid: string, merchant: string, city: string): string {
  const account = emv('00', 'br.gov.bcb.pix') + emv('01', '00000000-0000-0000-0000-000000000000') + emv('02', 'DEMONSTRACAO NAO PAGUE')
  const body =
    emv('00', '01') +
    emv('01', '12') +
    emv('26', account) +
    emv('52', '0000') +
    emv('53', '986') +
    emv('54', amount.toFixed(2)) +
    emv('58', 'BR') +
    emv('59', ascii(merchant, 25)) +
    emv('60', ascii(city, 15)) +
    emv('62', emv('05', txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || 'DEMO')) +
    '6304'
  return body + crc16(body)
}
