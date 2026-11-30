/**
 * /api/cron/direct-booking — manutenção do motor de reservas direto.
 *
 * GET (Vercel Cron, a cada 5–10 min): `Authorization: Bearer <CRON_SECRET>`.
 *   1. booking_expire_stale: holds vencidos e reservas sem pagamento no
 *      prazo (libera inventário) + limpeza de contadores antigos.
 *   2. Cancela no provedor os Pix/links pendentes dessas reservas.
 *   3. Mensagens pendentes (confirmação/cancelamento que nenhuma tela
 *      enviou — ex.: pagamento confirmado só por webhook).
 * Sem CRON_SECRET a rota recusa (503) — nunca roda aberta.
 */
import { timingSafeEqual } from 'crypto'
import type { NextRequest } from 'next/server'
import { cancelPendingPayments, json, notifyBooking, serviceClient, type NotifyKind } from '@/lib/booking/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

function bearerMatches(header: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`)
  const given = Buffer.from(header ?? '')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return json({ ok: false, error: 'cron_secret_not_configured' }, 503)
  if (!bearerMatches(request.headers.get('authorization'), secret)) {
    return json({ ok: false, error: 'unauthorized' }, 401)
  }
  const svc = serviceClient()
  if (!svc) return json({ ok: false, error: 'not_configured' }, 503)

  const { data: expired, error } = await svc.rpc('booking_expire_stale', { p_property_id: null })
  if (error) return json({ ok: false, error: 'expire_failed' }, 500)
  const result = (expired ?? {}) as { holds?: number; bookings?: number; pending_payment_ids?: string[] }
  const ids = (result.pending_payment_ids ?? []).filter(Boolean)
  if (ids.length) await cancelPendingPayments(ids, 'Prazo de pagamento da reserva encerrado')

  const { data: due } = await svc.rpc('booking_notifications_due', { p_limit: 25 })
  let sent = 0
  for (const item of (due ?? []) as { booking_id: string; kind: NotifyKind }[]) {
    if (await notifyBooking(svc, item.booking_id, item.kind)) sent += 1
  }

  return json({
    ok: true,
    holds_expired: result.holds ?? 0,
    bookings_expired: result.bookings ?? 0,
    payments_cancelled: ids.length,
    messages_sent: sent,
  })
}
