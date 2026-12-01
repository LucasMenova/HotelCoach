/**
 * POST /api/book/[slug]/hold — segura o inventário do carrinho (público).
 *
 * { action: 'create', session_id, check_in, check_out, promo_code,
 *   rooms: [{ room_type_id, rate_plan_id, package_id?, adults, children }],
 *   attribution, previous_token? }
 *   → { ok, hold: { token, expires_at, minutes }, quote }
 * { action: 'release', token } → { ok, released }
 *
 * Anti-abuso no banco (booking_hold_create): rate limit por IP e por hotel,
 * no máximo 3 holds ativos por IP, um carrinho por sessão, hold expira em
 * hold_minutes (5–30). O IP vem do servidor, nunca do corpo.
 *
 * CAPTCHA opcional (Cloudflare Turnstile): com TURNSTILE_SECRET_KEY no
 * ambiente, `create` exige `captcha_token` válido (action 'hold') antes de
 * qualquer escrita; falha → 403 { ok:false, error:'captcha_failed' }.
 * `release` não pede captcha: só libera um hold cujo token secreto o
 * próprio carrinho já tem.
 */
import { clientIp, isSlug, json, readBody, serviceClient, statusFor, unavailable, userAgent } from '@/lib/booking/server'
import { captchaFailed, verifyCaptcha } from '@/lib/booking/turnstile'

export const dynamic = 'force-dynamic'

function str(v: unknown, max = 80): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null
}

function int(v: unknown, def: number, min: number, max: number): number {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}

export async function POST(req: Request, { params }: { params: { slug: string } }) {
  if (!isSlug(params.slug)) return json({ ok: false, error: 'not_found' }, 404)
  const body = await readBody(req)
  const svc = serviceClient()
  if (!svc) return unavailable()

  if (body.action === 'release') {
    const token = str(body.token, 64)
    if (!token) return json({ ok: true, released: false })
    const { data } = await svc.rpc('booking_hold_release', { p_slug: params.slug, p_token: token })
    return json(data ?? { ok: true, released: false })
  }

  if (!(await verifyCaptcha(req, body.captcha_token, 'hold'))) return captchaFailed()

  const rooms = Array.isArray(body.rooms) ? body.rooms.slice(0, 8) : []
  const attr = body.attribution && typeof body.attribution === 'object' ? (body.attribution as Record<string, unknown>) : {}
  const payload = {
    session_id: str(body.session_id, 64),
    previous_token: str(body.previous_token, 64),
    check_in: str(body.check_in, 10),
    check_out: str(body.check_out, 10),
    promo_code: str(body.promo_code, 40),
    rooms: rooms.map((r) => {
      const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
      return {
        room_type_id: str(o.room_type_id),
        rate_plan_id: str(o.rate_plan_id),
        package_id: str(o.package_id),
        adults: int(o.adults, 2, 1, 10),
        children: int(o.children, 0, 0, 8),
      }
    }),
    attribution: Object.fromEntries(
      Object.entries(attr)
        .filter(([, v]) => typeof v === 'string')
        .slice(0, 16)
        .map(([k, v]) => [k.slice(0, 40), String(v).slice(0, 200)]),
    ),
  }

  const { data, error } = await svc.rpc('booking_hold_create', {
    p_slug: params.slug,
    p_payload: payload,
    p_ip: clientIp(req),
    p_user_agent: userAgent(req),
  })
  if (error || !data) return json({ ok: false, error: 'server_error' }, 500)
  const res = data as { ok: boolean; error?: string }
  return json(res, res.ok ? 200 : statusFor(res.error))
}
