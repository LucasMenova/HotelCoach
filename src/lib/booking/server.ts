/**
 * Motor de reservas direto — camada de servidor (rotas /api/book/**).
 *
 * As regras vivem no banco (migration 116, RPCs booking_* com service
 * role). Aqui ficam só as pontes com o que é exclusivo do servidor:
 *   • cobrança por hotel — createCharge / refundPayment / cancelPayment /
 *     refreshPayment (src/lib/integrations/payments/server.ts);
 *   • mensagens ao hóspede — sendGuestMessage
 *     (src/lib/integrations/messaging/server.ts);
 *   • IP do cliente para rate limit (nunca aceito do corpo da requisição).
 *
 * Modo demonstração: sem credenciais, createCharge devolve simulated=true
 * (Pix fictício + link de demonstração) e sendGuestMessage simula o envio
 * (registrado na inbox). O fluxo segue igual; o gerente confirma a cobrança
 * em /manager/payments e o gatilho de payments confirma a reserva.
 */
import 'server-only'
import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { appUrl } from '@/lib/appUrl'
import {
  cancelPayment,
  createCharge,
  getPaymentSnapshot,
  refreshPayment,
  refundPayment,
} from '@/lib/integrations/payments/server'
import { sendGuestMessage } from '@/lib/integrations/messaging/server'
import { firstName, formatBRL, formatDateTime, formatLongDate } from './format'
import type { BookingView, ChargeInfo } from './types'

type Svc = ReturnType<typeof getServiceClient>

export function serviceClient(): Svc | null {
  try {
    return getServiceClient()
  } catch {
    return null
  }
}

export function json(data: unknown, status = 200, headers?: Record<string, string>) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store', ...(headers ?? {}) } })
}

export function unavailable() {
  return json({ ok: false, error: 'unavailable', message: 'Motor indisponível. Tente de novo em um momento.' }, 503)
}

/** IP do cliente: primeiro da cadeia X-Forwarded-For (Vercel), depois X-Real-IP. */
export function clientIp(req: Request): string | null {
  const xff = req.headers.get('x-forwarded-for')
  const ip = (xff ? xff.split(',')[0] : req.headers.get('x-real-ip') ?? '').trim()
  return ip ? ip.slice(0, 64) : null
}

export function userAgent(req: Request): string | null {
  return req.headers.get('user-agent')?.slice(0, 300) ?? null
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const text = await req.text()
    if (text.length > 32_000) return {}
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function isSlug(s: unknown): s is string {
  return typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{1,63}$/.test(s)
}

export function isToken(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
}

const ERROR_STATUS: Record<string, number> = {
  not_found: 404,
  not_published: 404,
  rate_limited: 429,
  too_many_holds: 429,
  sold_out: 409,
  price_changed: 409,
  hold_not_found: 409,
  hold_already_used: 409,
  hold_released: 409,
  not_cancellable: 409,
  not_editable: 409,
}

export function statusFor(error: unknown): number {
  return (typeof error === 'string' && ERROR_STATUS[error]) || 400
}

export function manageUrl(slug: string, token: string): string {
  return `${appUrl()}/book/${encodeURIComponent(slug)}/manage/${token}`
}

// ═════════════════════════════════════════════════════════════════════
// Cobranças
// ═════════════════════════════════════════════════════════════════════

type CheckoutBooking = {
  id: string
  code: string
  token: string
  status: string
  property_id: string
  amount_due_now: number
  amount_paid: number
  payment_option: 'deposit' | 'full'
  payment_method: 'pix' | 'card'
  payment_deadline: string | null
  primary_reservation_id: string | null
  primary_folio_id: string | null
  guest: { name: string; email: string; phone: string | null; document: string | null }
  hotel_name: string | null
  charges: { payment_id: string; status: string; simulated: boolean; amount: number }[]
}

export async function chargeInfo(paymentId: string): Promise<ChargeInfo | null> {
  const snap = await getPaymentSnapshot(paymentId).catch(() => null)
  if (!snap) return null
  return {
    payment_id: snap.id,
    status: snap.status,
    simulated: snap.simulated,
    pix: snap.pix ?? undefined,
    checkoutUrl: snap.checkoutUrl ?? undefined,
  }
}

/**
 * Cria a cobrança do valor devido (sinal, total ou o que faltar) e liga ao
 * booking. reference.type 'booking' (id = reserva principal) e folio
 * principal: o pagamento aprovado vira lançamento no folio (109) e o
 * gatilho de payments confirma a reserva (116).
 */
export async function createBookingCharge(
  svc: Svc,
  slug: string,
  booking: CheckoutBooking,
  method: 'pix' | 'card',
): Promise<{ ok: true; charge: ChargeInfo } | { ok: false; error: string; code?: string }> {
  const amount = Math.round((Number(booking.amount_due_now) - Number(booking.amount_paid ?? 0)) * 100) / 100
  if (!(amount > 0) || !booking.primary_reservation_id) return { ok: false, error: 'Nada a cobrar.', code: 'invalid' }

  const deadline = booking.payment_deadline ? new Date(booking.payment_deadline).getTime() : Date.now() + 60 * 60_000
  const minutes = Math.max(15, Math.round((deadline - Date.now()) / 60_000))
  const kind = booking.payment_option === 'deposit' ? 'deposit' : 'full'
  const label = kind === 'deposit' ? 'Sinal' : 'Pagamento'

  const res = await createCharge(booking.property_id, {
    amount,
    method,
    description: `${label} · reserva ${booking.code} · ${booking.hotel_name ?? 'hotel'}`,
    customer: {
      name: booking.guest.name,
      email: booking.guest.email,
      phone: booking.guest.phone ?? undefined,
      cpf: booking.guest.document ?? undefined,
    },
    reference: { type: 'booking', id: booking.primary_reservation_id },
    folioId: booking.primary_folio_id ?? undefined,
    expiresInMinutes: minutes,
    successUrl: manageUrl(slug, booking.token),
  })
  if (!res.ok) return { ok: false, error: res.error, code: res.code }

  const { error } = await svc.rpc('booking_attach_charge', {
    p_booking_id: booking.id,
    p_payment_id: res.paymentId,
    p_kind: kind,
    p_amount: amount,
    p_method: method,
    p_simulated: res.simulated,
  })
  if (error) return { ok: false, error: 'Não foi possível registrar a cobrança.', code: 'provider_error' }

  return {
    ok: true,
    charge: {
      payment_id: res.paymentId,
      status: res.status,
      simulated: res.simulated,
      pix: res.pix,
      checkoutUrl: res.checkoutUrl,
    },
  }
}

/** Sincroniza cobranças pendentes com o provedor (o gatilho confirma). */
export async function syncPendingCharges(view: BookingView): Promise<boolean> {
  const pending = view.charges.filter((c) => (c.status === 'pending' || c.status === 'authorized') && !c.simulated)
  if (pending.length === 0) return false
  await Promise.all(pending.slice(0, 3).map((c) => refreshPayment(c.payment_id).catch(() => null)))
  return true
}

export async function executeRefunds(
  refunds: { payment_id: string; amount: number }[],
  cancelIds: string[],
): Promise<{ refunded: number; failed: string[] }> {
  let refunded = 0
  const failed: string[] = []
  for (const r of refunds) {
    const res = await refundPayment(r.payment_id, {
      amount: r.amount,
      reason: 'Cancelamento pelo hóspede (motor de reservas)',
    }).catch(() => ({ ok: false as const, error: 'falha' }))
    if (res.ok) refunded += r.amount
    else failed.push(r.payment_id)
  }
  for (const id of cancelIds) {
    await cancelPayment(id, { reason: 'Reserva cancelada pelo hóspede' }).catch(() => null)
  }
  return { refunded: Math.round(refunded * 100) / 100, failed }
}

export async function cancelPendingPayments(ids: string[], reason: string) {
  for (const id of ids.slice(0, 50)) {
    await cancelPayment(id, { reason }).catch(() => null)
  }
}

// ═════════════════════════════════════════════════════════════════════
// Mensagens ao hóspede
// ═════════════════════════════════════════════════════════════════════

export type NotifyKind = 'received' | 'confirmed' | 'cancelled'

type MessageContext = {
  ok: boolean
  token: string
  property_id: string
  primary_reservation_id: string | null
  guest_id: string | null
  booking: BookingView
}

function roomsLine(v: BookingView): string {
  return v.quote.rooms
    .map((r) => `${r.room_type_name} · ${r.package_name ?? r.rate_plan_name}`)
    .join('; ')
}

function policyLine(v: BookingView): string {
  const nrf = v.quote.rooms.some((r) => !r.policy.refundable)
  const free = v.quote.rooms
    .map((r) => r.policy.free_until)
    .filter((x): x is string => !!x)
    .sort()[0]
  if (nrf && !free) return 'Tarifa não reembolsável.'
  if (free) return `Cancelamento gratuito até ${formatDateTime(free)}.`
  return 'Consulte a política de cancelamento no link abaixo.'
}

function composeMessage(kind: NotifyKind | 'link', ctx: MessageContext): { subject: string; body: string } {
  const v = ctx.booking
  const hotel = v.hotel.name
  const url = manageUrl(v.hotel.slug, ctx.token)
  const name = firstName(v.guest.name)
  const codes = v.rooms.length > 1 ? ` (quartos ${v.rooms.map((r) => r.code).join(', ')})` : ''
  const stay =
    `Chegada: ${formatLongDate(v.check_in)} · a partir das ${v.hotel.check_in_time}\n` +
    `Saída: ${formatLongDate(v.check_out)} · até ${v.hotel.check_out_time}\n` +
    `Quartos: ${roomsLine(v)}\n` +
    `Total: ${formatBRL(v.quote.totals.total)}`
  const contact = [v.hotel.address, v.hotel.contact_phone, v.hotel.contact_email].filter(Boolean).join(' · ')

  if (kind === 'received') {
    const due = Math.max(0, v.payment.amount_due_now - v.payment.amount_paid)
    return {
      subject: `Reserva ${v.code} recebida · ${hotel}`,
      body:
        `Olá, ${name}.\n\nRecebemos sua reserva no ${hotel}.\n\nCódigo: ${v.code}${codes}\n${stay}\n\n` +
        `Para confirmar, conclua o pagamento de ${formatBRL(due)}` +
        `${v.payment.option === 'deposit' ? ' (sinal)' : ''} até ${formatDateTime(v.payment.deadline)}.\n` +
        `Pagar e gerenciar a reserva: ${url}\n\nSem o pagamento no prazo, a reserva é liberada automaticamente.` +
        (contact ? `\n\n${hotel} · ${contact}` : ''),
    }
  }
  if (kind === 'confirmed') {
    const balance = Math.max(0, v.payment.balance)
    const withdrawal =
      v.hotel.withdrawal_days > 0
        ? `\nDireito de arrependimento: cancelamento sem custo em até ${v.hotel.withdrawal_days} dias da compra, antes do check-in.`
        : ''
    return {
      subject: `Reserva ${v.code} confirmada · ${hotel}`,
      body:
        `Olá, ${name}.\n\nSua reserva está confirmada.\n\nCódigo: ${v.code}${codes}\n${stay}\n` +
        `Pago: ${formatBRL(v.payment.amount_paid - v.payment.refunded)}` +
        (balance > 0 ? ` · saldo no check-in: ${formatBRL(balance)}` : '') +
        `\n\n${policyLine(v)}${withdrawal}\n\nGerenciar a reserva: ${url}` +
        (contact ? `\n\n${hotel} · ${contact}` : ''),
    }
  }
  if (kind === 'cancelled') {
    if (v.status === 'expired') {
      return {
        subject: `Reserva ${v.code} liberada · ${hotel}`,
        body:
          `Olá, ${name}.\n\nO prazo de pagamento terminou e a reserva ${v.code} foi liberada.\n` +
          `Para reservar de novo: ${appUrl()}/book/${encodeURIComponent(v.hotel.slug)}` +
          (contact ? `\n\n${hotel} · ${contact}` : ''),
      }
    }
    const refund = Math.max(0, v.payment.amount_paid - (v.cancel_fee ?? 0))
    return {
      subject: `Reserva ${v.code} cancelada · ${hotel}`,
      body:
        `Olá, ${name}.\n\nSua reserva ${v.code} foi cancelada.\n` +
        (v.payment.amount_paid > 0
          ? `Multa retida: ${formatBRL(v.cancel_fee ?? 0)} · estorno: ${formatBRL(refund)} (no prazo do meio de pagamento).\n`
          : '') +
        `Detalhes: ${url}` +
        (contact ? `\n\n${hotel} · ${contact}` : ''),
    }
  }
  return {
    subject: `Sua reserva ${v.code} · ${hotel}`,
    body: `Olá, ${name}.\n\nAqui está o link para ver e gerenciar a reserva ${v.code}:\n${url}\n\nSe não foi você que pediu, ignore esta mensagem.`,
  }
}

async function loadContext(svc: Svc, bookingId: string): Promise<MessageContext | null> {
  const { data, error } = await svc.rpc('booking_message_context', { p_booking_id: bookingId })
  const ctx = data as MessageContext | null
  if (error || !ctx?.ok || !ctx.booking) return null
  return ctx
}

async function deliver(ctx: MessageContext, kind: NotifyKind | 'link') {
  const msg = composeMessage(kind, ctx)
  const v = ctx.booking
  const base = {
    to: { email: v.guest.email, phone: v.guest.phone ?? undefined, name: v.guest.name },
    subject: msg.subject,
    body: msg.body,
    reservationId: ctx.primary_reservation_id ?? undefined,
    guestId: ctx.guest_id ?? undefined,
  }
  let res = await sendGuestMessage(ctx.property_id, { channel: 'email', ...base }).catch(
    () => ({ ok: false as const, error: 'Falha ao enviar.' }),
  )
  if (!res.ok && v.guest.phone) {
    res = await sendGuestMessage(ctx.property_id, { channel: 'auto', ...base }).catch(
      () => ({ ok: false as const, error: 'Falha ao enviar.' }),
    )
  }
  return res.ok
    ? { ok: true, channel: res.channel, simulated: res.simulated, message_id: res.messageId }
    : { ok: false, error: res.error.slice(0, 200) }
}

/** Envia (uma vez) a mensagem do estado atual do booking. Nunca lança. */
export async function notifyBooking(svc: Svc, bookingId: string, kind: NotifyKind): Promise<boolean> {
  try {
    const { data: claimed } = await svc.rpc('booking_claim_notification', { p_booking_id: bookingId, p_kind: kind })
    if (claimed !== true) return false
    const ctx = await loadContext(svc, bookingId)
    if (!ctx) {
      await svc.rpc('booking_mark_notified', { p_booking_id: bookingId, p_kind: kind, p_result: { ok: false, error: 'context' } })
      return false
    }
    const result = await deliver(ctx, kind)
    await svc.rpc('booking_mark_notified', { p_booking_id: bookingId, p_kind: kind, p_result: result })
    return result.ok
  } catch {
    return false
  }
}

export function kindForStatus(status: string): NotifyKind {
  return status === 'confirmed' ? 'confirmed' : status === 'pending_payment' ? 'received' : 'cancelled'
}

/** Link de gestão ("esqueci o link") ou reenvio pelo gerente. */
export async function sendBookingMessage(
  svc: Svc,
  bookingId: string,
  mode: 'link' | 'resend',
): Promise<{ ok: boolean; channel?: string; simulated?: boolean; error?: string }> {
  const ctx = await loadContext(svc, bookingId)
  if (!ctx) return { ok: false, error: 'Reserva não encontrada.' }
  const kind = mode === 'link' ? 'link' : kindForStatus(ctx.booking.status)
  const result = await deliver(ctx, kind)
  await svc.rpc('booking_mark_notified', { p_booking_id: bookingId, p_kind: mode, p_result: { ...result, kind } })
  return result
}

// ═════════════════════════════════════════════════════════════════════
// Feeds do Google Hotel Center
// ═════════════════════════════════════════════════════════════════════

export type FeedLoad =
  | { ok: true; feed: import('./google-feed').FeedData }
  | { ok: false; status: number; code: string }

export async function loadGoogleFeed(
  slug: string,
  key: string | null,
  opts: { from?: string | null; days?: number; nights?: number } = {},
): Promise<FeedLoad> {
  if (!isSlug(slug) || !key || !/^[0-9a-f]{32}$/.test(key)) return { ok: false, status: 403, code: 'forbidden' }
  const svc = serviceClient()
  if (!svc) return { ok: false, status: 503, code: 'unavailable' }
  const { data, error } = await svc.rpc('booking_google_feed', {
    p_slug: slug,
    p_token: key,
    p_from: opts.from ?? null,
    p_days: opts.days ?? 60,
    p_max_nights: opts.nights ?? 3,
    p_adults: 2,
  })
  if (error || !data) return { ok: false, status: 500, code: 'server_error' }
  const res = data as { ok: boolean; error?: string }
  if (!res.ok) {
    const status = res.error === 'not_found' ? 404 : res.error === 'disabled' ? 409 : 403
    return { ok: false, status, code: res.error ?? 'forbidden' }
  }
  return { ok: true, feed: data as import('./google-feed').FeedData }
}
