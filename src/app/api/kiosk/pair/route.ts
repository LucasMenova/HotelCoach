/**
 * POST /api/kiosk/pair  { slug, code }
 *
 * Pareia um tablet com o hotel usando o código de 8 caracteres gerado pelo
 * gerente em /manager/kiosk (válido por 15 min). Devolve o token do
 * dispositivo UMA vez; o banco guarda só o sha256.
 */
import type { NextRequest } from 'next/server'
import { clientIp, hashToken, json, newDeviceToken, serviceClient, str } from '../_lib/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// Freio simples contra força bruta por IP (por instância).
const attempts = new Map<string, { n: number; at: number }>()
const WINDOW_MS = 10 * 60 * 1000
const MAX_ATTEMPTS = 12

export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {}
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    /* corpo inválido */
  }
  const slug = str(body.slug, 80)
  const code = str(body.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!slug || code.length !== 8) return json({ ok: false, error: 'invalid_code' }, 400)

  const ip = clientIp(req) ?? 'unknown'
  const now = Date.now()
  const a = attempts.get(ip)
  if (a && now - a.at < WINDOW_MS && a.n >= MAX_ATTEMPTS) return json({ ok: false, error: 'rate_limited' }, 429)

  const db = serviceClient()
  if (!db) return json({ ok: false, error: 'server_not_configured' }, 503)

  const token = newDeviceToken()
  const { data, error } = await db.rpc('kiosk_device_pair', {
    p_property_id: slug,
    p_code: code,
    p_token_hash: hashToken(token),
    p_user_agent: req.headers.get('user-agent')?.slice(0, 300) ?? null,
    p_ip: ip,
  })
  if (error) return json({ ok: false, error: 'server_error' }, 500)
  const res = data as { ok: boolean; error?: string; device?: unknown }
  if (!res?.ok) {
    attempts.set(ip, a && now - a.at < WINDOW_MS ? { n: a.n + 1, at: a.at } : { n: 1, at: now })
    await new Promise((r) => setTimeout(r, 500))
    return json({ ok: false, error: res?.error ?? 'invalid_code' }, 400)
  }
  attempts.delete(ip)
  return json({ ok: true, token, device: res.device })
}
