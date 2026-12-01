/**
 * POST /api/book/admin/notify — reenviar ao hóspede a mensagem da reserva
 * direta (painel /manager/direct-booking). Sessão de membro do hotel;
 * direct_booking_admin_check confere o acesso antes do envio.
 *
 * { booking_id } → { ok, channel, simulated }
 */
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { json, readBody, sendBookingMessage, serviceClient, unavailable } from '@/lib/booking/server'

export const dynamic = 'force-dynamic'

function sessionClient() {
  const cookieStore = cookies()
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
  })
}

export async function POST(req: Request) {
  const body = await readBody(req)
  const bookingId = typeof body.booking_id === 'string' ? body.booking_id.slice(0, 80) : ''
  if (!bookingId) return json({ ok: false, error: 'invalid' }, 400)

  const auth = sessionClient()
  const {
    data: { user },
  } = await auth.auth.getUser()
  if (!user) return json({ ok: false, error: 'unauthenticated' }, 401)
  const { data: check } = await auth.rpc('direct_booking_admin_check', { p_booking_id: bookingId })
  if (!(check as { ok?: boolean } | null)?.ok) return json({ ok: false, error: 'not_found' }, 404)

  const svc = serviceClient()
  if (!svc) return unavailable()
  const res = await sendBookingMessage(svc, bookingId, 'resend')
  return json(res, res.ok ? 200 : 502)
}
