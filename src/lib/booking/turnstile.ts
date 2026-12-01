/**
 * Cloudflare Turnstile no servidor (motor de reservas direto).
 *
 * Opcional: só valida quando `TURNSTILE_SECRET_KEY` existe no ambiente
 * (Vercel → Settings → Environment Variables). Sem a chave, `verifyCaptcha`
 * devolve ok e o motor segue como antes. O par no cliente é
 * `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (ver src/components/booking/Turnstile.tsx).
 *
 * Tokens são de uso único e valem 300 s: cada hold/checkout pede um novo.
 * Token ausente/inválido ou recusado pela Cloudflare → bloqueia. Se a própria
 * Cloudflare estiver fora (timeout, rede, 5xx), libera e registra no log:
 * o motor não pode parar de vender por indisponibilidade de terceiro, e os
 * limites por IP/e-mail e de holds continuam valendo.
 */
import { clientIp, json } from './server'

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

type SiteverifyResult = {
  success: boolean
  action?: string
  hostname?: string
  'error-codes'?: string[]
}

export function captchaRequired(): boolean {
  return !!process.env.TURNSTILE_SECRET_KEY
}

/**
 * Valida o token enviado no corpo (`captcha_token`). `action` precisa bater
 * com o `action` do widget ('hold' | 'checkout') quando a Cloudflare o devolve.
 */
export async function verifyCaptcha(req: Request, token: unknown, action: 'hold' | 'checkout'): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY
  if (!secret) return true
  if (typeof token !== 'string' || token.length < 10 || token.length > 2048) return false

  const form = new URLSearchParams()
  form.set('secret', secret)
  form.set('response', token)
  const ip = clientIp(req)
  if (ip) form.set('remoteip', ip)

  try {
    const res = await fetch(SITEVERIFY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    if (res.status >= 500) {
      console.warn('[turnstile] siteverify indisponível', res.status, action)
      return true
    }
    if (!res.ok) return false
    const data = (await res.json()) as SiteverifyResult
    if (!data.success) return false
    return !data.action || data.action === action
  } catch (err) {
    console.warn('[turnstile] siteverify sem resposta', action, err instanceof Error ? err.name : 'erro')
    return true
  }
}

export function captchaFailed() {
  return json({ ok: false, error: 'captcha_failed' }, 403)
}
