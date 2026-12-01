/**
 * POST /api/stay/send-link — gera o link do portal do hóspede e envia.
 * { reservation_id, channel: 'whatsapp' | 'email' | 'sms' | 'auto' | 'copy', regenerate? }
 *
 * Sessão do usuário (cookies): stay_portal_link checa o papel na
 * propriedade (owner/manager/staff) e devolve o token + contato do hóspede.
 * Envio via sendGuestMessage (contrato do agente de Mensageria). Sem
 * credenciais (not_configured) o envio é registrado em modo demonstração
 * (reservation_communications, status 'queued', provider 'demonstracao').
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { appUrl } from '@/lib/appUrl'
import { sendGuestMessage, type MessageChannel } from '@/lib/integrations/messaging/server'

export const dynamic = 'force-dynamic'

type LinkResult = {
  ok: boolean
  error?: string
  token: string
  path: string
  property_id: string
  reservation_id: string
  confirmation_code: string
  phase: 'pre_arrival' | 'in_stay' | 'post_stay' | 'closed'
  check_in_date: string
  check_out_date: string
  hotel_name: string
  guest: { id: string | null; name: string | null; first_name: string | null; email: string | null; phone: string | null }
}

const CHANNELS = new Set(['whatsapp', 'email', 'sms', 'auto', 'copy'])

function ddmm(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}

function composeMessage(link: LinkResult, url: string): { subject: string; body: string } {
  const hello = link.guest.first_name ? `Olá, ${link.guest.first_name}.` : 'Olá.'
  const subject = `Seu portal do hóspede · ${link.hotel_name}`
  if (link.phase === 'pre_arrival') {
    return {
      subject,
      body: `${hello} Sua estadia no ${link.hotel_name} começa em ${ddmm(link.check_in_date)}. No seu portal você antecipa pedidos, conhece as ofertas e deixa tudo pronto para a chegada: ${url}`,
    }
  }
  if (link.phase === 'post_stay') {
    return {
      subject: `Sua conta · ${link.hotel_name}`,
      body: `${hello} Obrigado pela estadia no ${link.hotel_name}. Sua conta final está aqui: ${url}`,
    }
  }
  return {
    subject,
    body: `${hello} Este é o seu portal no ${link.hotel_name}: conta, pedidos ao quarto, serviços e check-out expresso em um só lugar. ${url}`,
  }
}

export async function POST(request: NextRequest) {
  let body: { reservation_id?: string; channel?: string; regenerate?: boolean } = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  const channel = (CHANNELS.has(body.channel ?? '') ? body.channel : 'auto') as MessageChannel | 'copy'
  if (!body.reservation_id || typeof body.reservation_id !== 'string') {
    return NextResponse.json({ ok: false, error: 'invalid_request' }, { status: 400 })
  }

  const cookieStore = cookies()
  const auth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const {
    data: { user },
  } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })

  const { data: link, error: linkErr } = await auth.rpc('stay_portal_link', {
    p_reservation_id: body.reservation_id,
    p_regenerate: body.regenerate === true,
  })
  if (linkErr) return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })
  const l = link as LinkResult
  if (!l?.ok) return NextResponse.json({ ok: false, error: l?.error ?? 'unavailable' }, { status: 400 })

  const url = `${appUrl()}${l.path}`

  const markSent = (args: { channel: string; simulated: boolean; messageId?: string | null; log: boolean; recipient?: string | null; subject?: string; text?: string }) =>
    auth.rpc('stay_portal_mark_sent', {
      p_token: l.token,
      p_channel: args.channel,
      p_simulated: args.simulated,
      p_message_id: args.messageId ?? null,
      p_log: args.log,
      p_recipient: args.recipient ?? null,
      p_subject: args.subject ?? null,
      p_body: args.text ?? null,
    })

  if (channel === 'copy') {
    await markSent({ channel: 'copy', simulated: false, log: false })
    return NextResponse.json({ ok: true, url, channel: 'copy', simulated: false, demo: false })
  }

  const phone = l.guest.phone || undefined
  const email = l.guest.email || undefined
  const resolved: Exclude<MessageChannel, 'auto'> | null =
    channel === 'auto' ? (phone ? 'whatsapp' : email ? 'email' : null) : channel
  if (!resolved) return NextResponse.json({ ok: false, error: 'missing_contact', url }, { status: 400 })
  if ((resolved === 'whatsapp' || resolved === 'sms') && !phone) {
    return NextResponse.json({ ok: false, error: 'missing_phone', url }, { status: 400 })
  }
  if (resolved === 'email' && !email) return NextResponse.json({ ok: false, error: 'missing_email', url }, { status: 400 })

  const { subject, body: text } = composeMessage(l, url)
  const result = await sendGuestMessage(l.property_id, {
    channel: resolved,
    to: { phone, email, name: l.guest.name ?? undefined },
    subject,
    body: text,
    reservationId: l.reservation_id,
    guestId: l.guest.id ?? undefined,
    logToInbox: true,
  }).catch((e: unknown) => {
    console.error('[stay] sendGuestMessage lançou exceção', e)
    return { ok: false as const, error: 'Falha ao contatar o provedor de mensagens.', code: 'provider_error' as const }
  })

  if (result.ok) {
    await markSent({ channel: result.channel, simulated: result.simulated, messageId: result.messageId, log: false })
    return NextResponse.json({ ok: true, url, channel: result.channel, simulated: result.simulated, demo: false })
  }

  if (result.code === 'not_configured') {
    await markSent({
      channel: resolved,
      simulated: true,
      log: true,
      recipient: resolved === 'email' ? email : phone,
      subject,
      text,
    })
    return NextResponse.json({ ok: true, url, channel: resolved, simulated: true, demo: true })
  }

  return NextResponse.json({ ok: false, error: result.error, url }, { status: 502 })
}
