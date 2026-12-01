/**
 * POST /api/book/[slug]/checkout — fecha a reserva direta (público).
 *
 * Corpo: { idempotency_key, hold_token, expected_total, guest: { name,
 * email, phone, document_number, country }, extras: [{ id, qty }],
 * arrival_time, special_requests, payment_option ('deposit'|'full'),
 * payment_method ('pix'|'card'), terms_accepted, marketing_opt_in,
 * captcha_token? }
 *
 * 0. CAPTCHA opcional (Cloudflare Turnstile): com TURNSTILE_SECRET_KEY no
 *    ambiente, valida `captcha_token` (action 'checkout') antes de qualquer
 *    escrita; falha → 403 { ok:false, error:'captcha_failed' }.
 *
 * 1. booking_checkout (service role): lock por tipo + recontagem de
 *    inventário + preço conferido contra o total exibido + criação atômica
 *    (hóspede, reservations, itens, folios, uso de promo, booking pendente).
 *    Idempotente pela Idempotency-Key — repetir devolve o mesmo booking e a
 *    mesma cobrança pendente.
 * 2. createCharge (reference.type 'booking') do sinal ou do total e
 *    booking_attach_charge. Sem provedor: cobrança de demonstração.
 * 3. Mensagem "reserva recebida" com o link de pagamento/gestão.
 *
 * Resposta: { ok, booking: { id, code, token, status, amount_due_now,
 * total }, charge, charge_error? }
 */
import {
  chargeInfo,
  clientIp,
  createBookingCharge,
  isSlug,
  json,
  kindForStatus,
  notifyBooking,
  readBody,
  serviceClient,
  statusFor,
  unavailable,
  userAgent,
} from '@/lib/booking/server'
import { captchaFailed, verifyCaptcha } from '@/lib/booking/turnstile'
import type { ChargeInfo } from '@/lib/booking/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

type Booking = Parameters<typeof createBookingCharge>[2] & { total: number; codes: string[] }

function str(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null
}

export async function POST(req: Request, { params }: { params: { slug: string } }) {
  if (!isSlug(params.slug)) return json({ ok: false, error: 'not_found' }, 404)
  const body = await readBody(req)
  const svc = serviceClient()
  if (!svc) return unavailable()
  if (!(await verifyCaptcha(req, body.captcha_token, 'checkout'))) return captchaFailed()

  const g = (body.guest && typeof body.guest === 'object' ? body.guest : {}) as Record<string, unknown>
  const extras = Array.isArray(body.extras) ? body.extras.slice(0, 12) : []
  const payload = {
    idempotency_key: str(body.idempotency_key, 80) ?? str(req.headers.get('idempotency-key'), 80),
    hold_token: str(body.hold_token, 64),
    expected_total: typeof body.expected_total === 'number' ? body.expected_total : Number(body.expected_total),
    guest: {
      name: str(g.name, 120),
      email: str(g.email, 160),
      phone: str(g.phone, 30),
      document_type: str(g.document_type, 12),
      document_number: str(g.document_number, 24),
      country: str(g.country, 2),
    },
    extras: extras.map((x) => {
      const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
      return { id: str(o.id, 60), qty: Math.min(10, Math.max(0, Math.floor(Number(o.qty) || 0))) }
    }),
    arrival_time: str(body.arrival_time, 5),
    special_requests: str(body.special_requests, 1000),
    payment_option: str(body.payment_option, 10),
    payment_method: str(body.payment_method, 10),
    terms_accepted: body.terms_accepted === true,
    marketing_opt_in: body.marketing_opt_in === true,
  }

  const { data, error } = await svc.rpc('booking_checkout', {
    p_slug: params.slug,
    p_payload: payload,
    p_ip: clientIp(req),
    p_user_agent: userAgent(req),
  })
  if (error || !data) return json({ ok: false, error: 'server_error' }, 500)
  const res = data as { ok: boolean; error?: string; replayed?: boolean; booking?: Booking }
  if (!res.ok || !res.booking) return json(res, statusFor(res.error))

  const booking = res.booking
  let charge: ChargeInfo | null = null
  let chargeError: string | null = null

  if (booking.status === 'pending_payment') {
    const pending = booking.charges.find((c) => c.status === 'pending' || c.status === 'authorized')
    if (pending) {
      charge = await chargeInfo(pending.payment_id)
    } else {
      const created = await createBookingCharge(svc, params.slug, booking, booking.payment_method)
      if (created.ok) charge = created.charge
      else chargeError = created.error
    }
  }

  await notifyBooking(svc, booking.id, kindForStatus(booking.status))

  return json({
    ok: true,
    replayed: res.replayed === true,
    booking: {
      id: booking.id,
      code: booking.code,
      codes: booking.codes,
      token: booking.token,
      status: booking.status,
      amount_due_now: booking.amount_due_now,
      total: booking.total,
    },
    charge,
    charge_error: chargeError,
  })
}
