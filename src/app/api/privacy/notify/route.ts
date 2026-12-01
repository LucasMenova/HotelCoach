/**
 * POST /api/privacy/notify — resposta da equipe ao titular de uma
 * solicitação LGPD, por e-mail ou WhatsApp (sendGuestMessage).
 *
 * Corpo: { property_id, request_id, channel: 'email'|'whatsapp', subject?, message }
 * Exige sessão de owner/manager: privacy_request_detail (migration 112)
 * lança 42501 para os demais. O envio fica no histórico da solicitação
 * (privacy_request_add_event 'notified'), como prova de resposta (Art. 19).
 */
import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { sendGuestMessage } from '@/lib/integrations/messaging/server'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  let body: { property_id?: string; request_id?: string; channel?: string; subject?: string; message?: string } = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  const channel = body.channel === 'whatsapp' ? 'whatsapp' : body.channel === 'email' ? 'email' : null
  const message = (body.message ?? '').trim().slice(0, 4000)
  if (!body.property_id || !body.request_id || !channel || message.length < 10) {
    return NextResponse.json({ ok: false, error: 'Revise a mensagem.' }, { status: 400 })
  }

  const supa = createSupabaseServerClient()
  const {
    data: { user },
  } = await supa.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'Sessão expirada.' }, { status: 401 })

  const { data, error } = await supa.rpc('privacy_request_detail', {
    p_property_id: body.property_id,
    p_request_id: body.request_id,
  })
  if (error || !data) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 })

  const req = (data as {
    request: { protocol: string; requester_name: string; requester_email: string | null; requester_phone: string | null; guest_id: string | null }
  }).request
  const to = channel === 'email' ? { email: req.requester_email ?? undefined, name: req.requester_name } : { phone: req.requester_phone ?? undefined, name: req.requester_name }
  if (!to.email && !to.phone) {
    return NextResponse.json({ ok: false, error: 'O titular não informou contato para este canal.' }, { status: 400 })
  }

  const sent = await sendGuestMessage(body.property_id, {
    channel,
    to,
    subject: (body.subject ?? '').trim() || `Solicitação de privacidade ${req.protocol}`,
    body: message,
    guestId: req.guest_id ?? undefined,
    logToInbox: true,
  }).catch(() => ({ ok: false as const, error: 'Falha no envio.' }))

  const label = channel === 'email' ? 'e-mail' : 'WhatsApp'
  if (!sent.ok) {
    await supa.rpc('privacy_request_add_event', {
      p_property_id: body.property_id,
      p_request_id: body.request_id,
      p_action: 'note',
      p_notes: `Resposta por ${label} não enviada: ${sent.error}`,
      p_payload: { channel },
    })
    return NextResponse.json({ ok: false, error: `Não foi possível enviar por ${label}. ${sent.error}` }, { status: 502 })
  }

  const excerpt = message.length > 280 ? `${message.slice(0, 277)}…` : message
  await supa.rpc('privacy_request_add_event', {
    p_property_id: body.property_id,
    p_request_id: body.request_id,
    p_action: 'notified',
    p_notes: `Resposta enviada por ${label}${sent.simulated ? ' (demonstração)' : ''}: “${excerpt}”`,
    p_payload: { channel, message_id: sent.messageId, simulated: sent.simulated },
  })
  return NextResponse.json({ ok: true, simulated: sent.simulated })
}
