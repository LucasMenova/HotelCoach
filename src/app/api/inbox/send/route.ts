/**
 * POST /api/inbox/send — envio de mensagem ao hóspede pela inbox.
 *
 * Corpo: { property_id, channel: 'whatsapp'|'email'|'sms'|'auto', body?, subject?,
 *          conversation_id?, reservation_id?, guest_id?, template_id? }
 *
 * O destinatário NUNCA vem do navegador: inbox_send_context (sessão do
 * usuário, checa papel na propriedade) resolve telefone/e-mail a partir da
 * conversa, reserva ou hóspede. Com template_id, o texto é preenchido no
 * servidor e, se o modelo tiver template aprovado na Meta, o WhatsApp sai
 * como template (fora da janela de 24h).
 */
import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { sendGuestMessageAs, type MessageChannel } from '@/lib/integrations/messaging/server'
import { fillTemplate, templateVariables, type TemplateContext } from '@/lib/integrations/messaging/contact'
import type { InboxTemplate } from '@/lib/integrations/messaging/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Body = {
  property_id?: string
  channel?: MessageChannel
  body?: string
  subject?: string
  conversation_id?: string | null
  reservation_id?: string | null
  guest_id?: string | null
  template_id?: string | null
}

type SendContext = {
  ok: boolean
  error?: string
  actor_profile_id: string | null
  conversation_id: string | null
  conversation_channel: string | null
  guest_id: string | null
  name: string | null
  phone: string | null
  email: string | null
  reservation_id: string | null
  reservation_code: string | null
  check_in_date: string | null
  check_out_date: string | null
  hotel_name: string | null
}

const CHANNELS: MessageChannel[] = ['whatsapp', 'email', 'sms', 'auto']

export async function POST(req: NextRequest) {
  let input: Body = {}
  try {
    input = (await req.json()) as Body
  } catch {
    return NextResponse.json({ ok: false, error: 'Corpo inválido.' }, { status: 400 })
  }
  const channel = input.channel ?? 'auto'
  if (!input.property_id || !CHANNELS.includes(channel)) {
    return NextResponse.json({ ok: false, error: 'Requisição inválida.' }, { status: 400 })
  }
  if (!input.conversation_id && !input.reservation_id && !input.guest_id) {
    return NextResponse.json({ ok: false, error: 'Informe a conversa, a reserva ou o hóspede.' }, { status: 400 })
  }

  const supabase = createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado.' }, { status: 401 })

  const { data: ctxData, error: ctxErr } = await supabase.rpc('inbox_send_context', {
    p_property_id: input.property_id,
    p_conversation_id: input.conversation_id ?? null,
    p_reservation_id: input.reservation_id ?? null,
    p_guest_id: input.guest_id ?? null,
  })
  if (ctxErr) return NextResponse.json({ ok: false, error: 'Sem acesso a esta propriedade.' }, { status: 403 })
  const ctx = ctxData as SendContext
  if (!ctx?.ok) return NextResponse.json({ ok: false, error: 'Conversa ou reserva não encontrada.' }, { status: 404 })

  const tctx: TemplateContext = {
    guestName: ctx.name,
    hotelName: ctx.hotel_name,
    checkIn: ctx.check_in_date,
    checkOut: ctx.check_out_date,
    reservationCode: ctx.reservation_code,
  }

  let body = (input.body ?? '').trim()
  let subject = input.subject?.trim() || undefined
  let template: { name: string; language?: string; variables?: string[] } | undefined

  if (input.template_id) {
    const { data: tplData } = await supabase.rpc('inbox_templates', { p_property_id: input.property_id })
    const tpl = ((tplData ?? []) as InboxTemplate[]).find((t) => t.id === input.template_id)
    if (!tpl) return NextResponse.json({ ok: false, error: 'Modelo não encontrado.' }, { status: 404 })
    if (tpl.provider_template_name && (channel === 'whatsapp' || channel === 'auto')) {
      template = {
        name: tpl.provider_template_name,
        language: tpl.provider_template_language ?? 'pt_BR',
        variables: templateVariables(tpl.body, tctx),
      }
      // Template aprovado sai exatamente como cadastrado na Meta.
      body = fillTemplate(tpl.body, tctx)
    } else if (!body) {
      body = fillTemplate(tpl.body, tctx)
    }
    if (!subject && tpl.subject) subject = fillTemplate(tpl.subject, tctx)
  }

  if (!body) return NextResponse.json({ ok: false, error: 'Escreva a mensagem.' }, { status: 400 })
  if (body.length > 4000) return NextResponse.json({ ok: false, error: 'Mensagem longa demais.' }, { status: 400 })

  const result = await sendGuestMessageAs(
    input.property_id,
    {
      channel,
      to: { phone: ctx.phone ?? undefined, email: ctx.email ?? undefined, name: ctx.name ?? undefined },
      subject,
      body,
      template,
      reservationId: ctx.reservation_id ?? undefined,
      guestId: ctx.guest_id ?? undefined,
    },
    {
      actorProfileId: ctx.actor_profile_id,
      // Conversa existente só é reaproveitada no mesmo canal.
      conversationId: ctx.conversation_channel === channel ? ctx.conversation_id : null,
      kind: 'manual',
    },
  )

  if (!result.ok) {
    const status = result.code === 'invalid' ? 400 : result.code === 'not_configured' ? 409 : 502
    return NextResponse.json(
      { ok: false, error: result.error, code: result.code, conversation_id: result.conversationId ?? null },
      { status },
    )
  }
  return NextResponse.json({
    ok: true,
    message_id: result.messageId,
    conversation_id: result.conversationId ?? null,
    channel: result.channel,
    simulated: result.simulated,
  })
}
