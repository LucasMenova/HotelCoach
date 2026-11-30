/**
 * /api/book/[slug]/booking — "gerenciar minha reserva" (público, por token).
 *
 * GET  ?token=<64 hex>
 *   Sincroniza cobranças pendentes com o provedor (o gatilho de payments
 *   confirma a reserva), expira prazos vencidos e envia, uma única vez, a
 *   mensagem do estado atual (confirmada / cancelada / liberada).
 *   → { ok, booking: BookingView }
 *
 * POST { token, action }
 *   'update' { patch: { name?, email?, phone?, arrival_time?, special_requests? } }
 *   'cancel' { reason? } → cancela dentro da política; estorna no provedor
 *            o valor devolvido (refundPayment) e cancela Pix pendente.
 *   'pay'    { method? } → gera nova cobrança do valor devido quando a
 *            anterior expirou (só reserva pendente, dentro do prazo).
 *
 * O token (64 hex, 244 bits) é o segredo do hóspede; o banco confere que a
 * reserva pertence ao hotel do slug.
 */
import {
  cancelPendingPayments,
  clientIp,
  createBookingCharge,
  executeRefunds,
  isSlug,
  isToken,
  json,
  kindForStatus,
  notifyBooking,
  readBody,
  serviceClient,
  statusFor,
  syncPendingCharges,
  unavailable,
} from '@/lib/booking/server'
import type { BookingView } from '@/lib/booking/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

type Svc = NonNullable<ReturnType<typeof serviceClient>>

async function load(svc: Svc, slug: string, token: string): Promise<BookingView | null> {
  const { data } = await svc.rpc('booking_manage_get', { p_slug: slug, p_token: token })
  const res = data as { ok: boolean; booking?: BookingView } | null
  return res?.ok && res.booking ? res.booking : null
}

export async function GET(req: Request, { params }: { params: { slug: string } }) {
  const token = new URL(req.url).searchParams.get('token')
  if (!isSlug(params.slug) || !isToken(token)) return json({ ok: false, error: 'not_found' }, 404)
  const svc = serviceClient()
  if (!svc) return unavailable()

  let view = await load(svc, params.slug, token)
  if (!view) return json({ ok: false, error: 'not_found' }, 404)

  if (view.status === 'pending_payment') {
    let changed = await syncPendingCharges(view)
    if (view.payment.deadline && new Date(view.payment.deadline).getTime() <= Date.now()) {
      const { data } = await svc.rpc('booking_expire_stale', { p_property_id: view.property_id })
      const ids = ((data as { pending_payment_ids?: string[] } | null)?.pending_payment_ids ?? []).filter(Boolean)
      if (ids.length) await cancelPendingPayments(ids, 'Prazo de pagamento da reserva encerrado')
      changed = true
    }
    if (changed) view = (await load(svc, params.slug, token)) ?? view
  }

  if (view.status !== 'pending_payment') {
    await notifyBooking(svc, view.id, kindForStatus(view.status))
  }
  return json({ ok: true, booking: view })
}

export async function POST(req: Request, { params }: { params: { slug: string } }) {
  if (!isSlug(params.slug)) return json({ ok: false, error: 'not_found' }, 404)
  const body = await readBody(req)
  const token = body.token
  if (!isToken(token)) return json({ ok: false, error: 'not_found' }, 404)
  const svc = serviceClient()
  if (!svc) return unavailable()
  const ip = clientIp(req)

  if (body.action === 'update') {
    const patch = (body.patch && typeof body.patch === 'object' ? body.patch : {}) as Record<string, unknown>
    const clean = Object.fromEntries(
      ['name', 'email', 'phone', 'arrival_time', 'special_requests']
        .filter((k) => k in patch)
        .map((k) => [k, typeof patch[k] === 'string' ? (patch[k] as string).slice(0, 1000) : null]),
    )
    const { data, error } = await svc.rpc('booking_manage_update', {
      p_slug: params.slug,
      p_token: token,
      p_patch: clean,
      p_ip: ip,
    })
    if (error || !data) return json({ ok: false, error: 'server_error' }, 500)
    const res = data as { ok: boolean; error?: string }
    return json(res, res.ok ? 200 : statusFor(res.error))
  }

  if (body.action === 'cancel') {
    const reason = typeof body.reason === 'string' ? body.reason.slice(0, 300) : null
    const { data, error } = await svc.rpc('booking_manage_cancel', {
      p_slug: params.slug,
      p_token: token,
      p_reason: reason,
      p_ip: ip,
    })
    if (error || !data) return json({ ok: false, error: 'server_error' }, 500)
    const res = data as {
      ok: boolean
      error?: string
      reason?: string
      kind?: string
      fee?: number
      refund_total?: number
      refunds?: { payment_id: string; amount: number }[]
      cancel_payment_ids?: string[]
      booking?: BookingView
    }
    if (!res.ok) return json(res, statusFor(res.error))
    const done = await executeRefunds(res.refunds ?? [], res.cancel_payment_ids ?? [])
    const view = (await load(svc, params.slug, token)) ?? res.booking
    if (view) await notifyBooking(svc, view.id, 'cancelled')
    return json({
      ok: true,
      kind: res.kind,
      fee: res.fee ?? 0,
      refund_total: res.refund_total ?? 0,
      refunded_now: done.refunded,
      refund_pending: done.failed.length > 0,
      booking: view,
    })
  }

  if (body.action === 'pay') {
    const view = await load(svc, params.slug, token)
    if (!view) return json({ ok: false, error: 'not_found' }, 404)
    if (!view.can_pay) return json({ ok: false, error: 'not_payable' }, 409)
    const method = body.method === 'card' || body.method === 'pix' ? body.method : view.payment.method
    const { data: ctx } = await svc.rpc('booking_message_context', { p_booking_id: view.id })
    const c = ctx as { ok: boolean; primary_reservation_id: string | null } | null
    if (!c?.ok) return json({ ok: false, error: 'not_found' }, 404)
    const { data: folio } = await svc
      .from('direct_bookings')
      .select('primary_folio_id, payment_deadline')
      .eq('id', view.id)
      .maybeSingle()
    const created = await createBookingCharge(
      svc,
      params.slug,
      {
        id: view.id,
        code: view.code,
        token,
        status: view.status,
        property_id: view.property_id,
        amount_due_now: view.payment.amount_due_now,
        amount_paid: view.payment.amount_paid,
        payment_option: view.payment.option,
        payment_method: method,
        payment_deadline: (folio?.payment_deadline as string | null) ?? view.payment.deadline,
        primary_reservation_id: c.primary_reservation_id,
        primary_folio_id: (folio?.primary_folio_id as string | null) ?? null,
        guest: { name: view.guest.name, email: view.guest.email, phone: view.guest.phone, document: null },
        hotel_name: view.hotel.name,
        charges: [],
      },
      method,
    )
    if (!created.ok) return json({ ok: false, error: 'charge_failed', message: created.error }, 502)
    return json({ ok: true, charge: created.charge })
  }

  return json({ ok: false, error: 'invalid_action' }, 400)
}
