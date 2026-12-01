/**
 * POST /api/inbox/simulate-inbound  { property_id, conversation_id, body? }
 *
 * Modo demonstração: registra uma resposta do hóspede como se viesse do
 * provedor (mesmo caminho do webhook: inbox_log_inbound), para exercitar a
 * inbox de ponta a ponta sem credenciais. Recusado (409) quando o canal da
 * conversa já está conectado — aí as respostas chegam pelo webhook real.
 */
import { randomUUID } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { getServiceClient } from '@/lib/supabase'
import { getMessagingStatus } from '@/lib/integrations/messaging/server'
import type { InboxChannel } from '@/lib/integrations/messaging/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CANNED: Record<InboxChannel, string[]> = {
  whatsapp: ['Perfeito, obrigado.', 'Combinado. Até mais tarde.', 'Ótimo, muito obrigada pela atenção.'],
  email: ['Obrigado pelo retorno. Está tudo certo.', 'Perfeito, aguardo a confirmação por aqui.'],
  sms: ['Ok, obrigado.', 'Recebido.'],
}

type Ctx = {
  ok: boolean
  conversation_id: string | null
  conversation_channel: InboxChannel | null
  name: string | null
  phone: string | null
  email: string | null
}

export async function POST(req: NextRequest) {
  let input: { property_id?: string; conversation_id?: string; body?: string } = {}
  try {
    input = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: 'Corpo inválido.' }, { status: 400 })
  }
  if (!input.property_id || !input.conversation_id) {
    return NextResponse.json({ ok: false, error: 'Requisição inválida.' }, { status: 400 })
  }

  const supabase = createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado.' }, { status: 401 })

  const { data, error } = await supabase.rpc('inbox_send_context', {
    p_property_id: input.property_id,
    p_conversation_id: input.conversation_id,
  })
  if (error) return NextResponse.json({ ok: false, error: 'Sem acesso a esta propriedade.' }, { status: 403 })
  const ctx = data as Ctx
  if (!ctx?.ok || !ctx.conversation_channel) {
    return NextResponse.json({ ok: false, error: 'Conversa não encontrada.' }, { status: 404 })
  }

  const channel = ctx.conversation_channel
  try {
    const status = await getMessagingStatus(input.property_id)
    if (status.channels[channel].live && !status.channels[channel].unsupported) {
      return NextResponse.json({ ok: false, error: 'Canal conectado: respostas chegam pelo provedor.' }, { status: 409 })
    }
    const options = CANNED[channel]
    const body = input.body?.trim().slice(0, 1000) || options[Math.floor(Math.random() * options.length)]
    const { data: logged, error: logErr } = await getServiceClient().rpc('inbox_log_inbound', {
      p_property_id: input.property_id,
      p_channel: channel,
      p_phone: channel === 'email' ? null : ctx.phone,
      p_email: channel === 'email' ? ctx.email : null,
      p_name: ctx.name,
      p_body: body,
      p_subject: null,
      p_provider: 'demo',
      p_provider_message_id: `sim_in_${randomUUID()}`,
      p_received_at: new Date().toISOString(),
      p_metadata: { simulated: true },
    })
    if (logErr) return NextResponse.json({ ok: false, error: 'Não foi possível registrar.' }, { status: 500 })
    return NextResponse.json({ ok: true, ...(logged as Record<string, unknown>) })
  } catch {
    return NextResponse.json({ ok: false, error: 'Servidor sem acesso às integrações.' }, { status: 503 })
  }
}
