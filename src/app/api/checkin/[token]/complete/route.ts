/**
 * POST /api/checkin/[token]/complete — conclui o check-in online.
 *
 * checkin_online_complete confere no banco as etapas exigidas pelo hotel
 * (dados FNRH, documento, assinatura, pagamento/caução quando obrigatórios)
 * e marca completed_at. Na primeira conclusão, envia a confirmação ao
 * hóspede pelo contrato de mensagens (sendGuestMessage: WhatsApp → e-mail
 * → SMS, modo demonstração sem credenciais). Falha no envio não desfaz a
 * conclusão.
 */
import { NextResponse } from 'next/server'
import { sendGuestMessage } from '@/lib/integrations/messaging/server'
import { fail, service, statusFor, validToken } from '../../_lib/server'

export const dynamic = 'force-dynamic'

type Completion = {
  ok: boolean
  error?: string
  missing?: string[]
  first_completion: boolean
  property_id: string
  property_name: string | null
  reservation_id: string
  guest_id: string | null
  confirmation_code: string
  check_in_date: string
  checkin_time: string
  eta: string | null
  guest: { name: string | null; email: string | null; phone: string | null }
  confirmation_sent_at: string | null
  payment_status: string
  deposit_status: string
}

function dateBR(iso: string): string {
  const [y, m, d] = iso.split('-')
  return d && m && y ? `${d}/${m}` : iso
}

export async function POST(_request: Request, { params }: { params: { token: string } }) {
  const token = params.token
  if (!validToken(token)) return fail('invalid_token', 404)
  const svc = service()
  if (!svc) return fail('service_unavailable', 503)

  const { data, error } = await svc.rpc('checkin_online_complete', { p_token: token })
  const c = data as Completion | null
  if (error || !c) return fail('complete_failed', 500)
  if (!c.ok) return fail(c.error ?? 'incomplete', statusFor(c.error), { missing: c.missing ?? [] })

  let confirmation: { sent: boolean; channel?: string; simulated?: boolean } = { sent: !!c.confirmation_sent_at }
  if (!c.confirmation_sent_at && (c.guest?.phone || c.guest?.email)) {
    const first = (c.guest.name ?? '').trim().split(/\s+/)[0]
    const hotel = c.property_name ?? 'o hotel'
    const body = [
      `${first ? `Olá, ${first}.` : 'Olá.'} Seu pré-check-in no ${hotel} está concluído.`,
      `Reserva ${c.confirmation_code} · chegada em ${dateBR(c.check_in_date)}, a partir das ${c.checkin_time}${c.eta ? ` · previsão ${c.eta}` : ''}.`,
      'Na chegada, apresente o documento original. Até breve.',
    ].join('\n')
    try {
      const sent = await sendGuestMessage(c.property_id, {
        channel: 'auto',
        to: { phone: c.guest.phone ?? undefined, email: c.guest.email ?? undefined, name: c.guest.name ?? undefined },
        subject: `Pré-check-in concluído · ${hotel}`,
        body,
        reservationId: c.reservation_id,
        guestId: c.guest_id ?? undefined,
      })
      if (sent.ok) {
        await svc.rpc('checkin_online_confirmation_sent', { p_token: token, p_channel: sent.channel })
        confirmation = { sent: true, channel: sent.channel, simulated: sent.simulated }
      }
    } catch {
      /* mensagem é melhor esforço */
    }
  }

  return NextResponse.json(
    {
      ok: true,
      first_completion: c.first_completion,
      eta: c.eta,
      payment_status: c.payment_status,
      deposit_status: c.deposit_status,
      confirmation,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
