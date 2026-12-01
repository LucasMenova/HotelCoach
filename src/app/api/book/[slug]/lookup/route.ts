/**
 * POST /api/book/[slug]/lookup — "perdi o link da reserva" (público).
 *
 * { code, email } → se conferirem, envia o link de gestão ao contato
 * cadastrado (e-mail; WhatsApp/SMS se o e-mail falhar). A resposta é sempre
 * a mesma frase, encontrando ou não — sem enumeração de reservas. Rate limit
 * por IP e por e-mail no banco (booking_lookup).
 */
import { clientIp, isSlug, json, readBody, sendBookingMessage, serviceClient, unavailable } from '@/lib/booking/server'

export const dynamic = 'force-dynamic'

const GENERIC = 'Se os dados conferirem, enviamos o link para o e-mail da reserva.'

export async function POST(req: Request, { params }: { params: { slug: string } }) {
  if (!isSlug(params.slug)) return json({ ok: false, error: 'not_found' }, 404)
  const body = await readBody(req)
  const code = typeof body.code === 'string' ? body.code.trim().slice(0, 20) : ''
  const email = typeof body.email === 'string' ? body.email.trim().slice(0, 160) : ''
  if (!code || !email) return json({ ok: false, error: 'invalid', message: 'Informe o código e o e-mail.' }, 400)

  const svc = serviceClient()
  if (!svc) return unavailable()
  const { data } = await svc.rpc('booking_lookup', {
    p_slug: params.slug,
    p_code: code,
    p_email: email,
    p_ip: clientIp(req),
  })
  const res = data as { ok: boolean; error?: string; found?: boolean; booking_id?: string } | null
  if (res?.error === 'rate_limited') {
    return json({ ok: false, error: 'rate_limited', message: 'Muitas tentativas. Tente de novo em alguns minutos.' }, 429)
  }
  if (res?.ok && res.found && res.booking_id) {
    await sendBookingMessage(svc, res.booking_id, 'link').catch(() => null)
  }
  return json({ ok: true, message: GENERIC })
}
