/**
 * POST /api/privacy/request — formulário público LGPD (sem login).
 *
 * Corpo: { hotel, type, name, email, phone?, document?, details?, website? }
 *   `website` é armadilha para robôs: preenchido, a resposta finge sucesso.
 *
 * Cria a solicitação em `pending_verification` (RPC service-role
 * privacy_public_request_create, migration 112) e envia o link de
 * verificação por e-mail via sendGuestMessage. O token nunca volta ao
 * navegador: só o titular, pelo e-mail, consegue confirmar. Sem mensageria
 * configurada, a equipe confere a identidade manualmente na fila.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { sendGuestMessage } from '@/lib/integrations/messaging/server'
import { appUrl } from '@/lib/appUrl'

export const dynamic = 'force-dynamic'

const TYPES = new Set(['access', 'export', 'correction', 'deletion', 'consent_withdrawal', 'sharing_info'])

const ERRORS: Record<string, { status: number; message: string }> = {
  hotel_not_found: { status: 404, message: 'Hotel não encontrado.' },
  invalid_type: { status: 400, message: 'Escolha o tipo de pedido.' },
  name_required: { status: 400, message: 'Informe seu nome completo.' },
  invalid_email: { status: 400, message: 'Informe um e-mail válido.' },
  rate_limited: { status: 429, message: 'Recebemos vários pedidos deste e-mail hoje. Tente de novo amanhã.' },
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown> = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  const str = (k: string, max: number) => (typeof body[k] === 'string' ? (body[k] as string).trim().slice(0, max) : '')

  if (str('website', 200)) {
    return NextResponse.json({ ok: true, protocol: null, verification: 'sent' })
  }

  const hotel = str('hotel', 80)
  const type = str('type', 40)
  const name = str('name', 160)
  const email = str('email', 200).toLowerCase()
  const phone = str('phone', 40)
  const document = str('document', 40)
  const details = str('details', 4000)

  if (!hotel || !TYPES.has(type) || name.length < 3 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return NextResponse.json({ ok: false, error: 'Revise os campos obrigatórios.' }, { status: 400 })
  }

  let svc: ReturnType<typeof getServiceClient>
  try {
    svc = getServiceClient()
  } catch {
    return NextResponse.json({ ok: false, error: 'Serviço indisponível. Tente de novo em um momento.' }, { status: 503 })
  }

  const { data, error } = await svc.rpc('privacy_public_request_create', {
    p_property_id: hotel,
    p_request_type: type,
    p_name: name,
    p_email: email,
    p_phone: phone || null,
    p_document: document || null,
    p_details: details || null,
  })
  if (error || !data) {
    return NextResponse.json({ ok: false, error: 'Não foi possível registrar. Tente de novo em um momento.' }, { status: 500 })
  }

  const res = data as {
    ok: boolean
    error?: string
    request_id?: string
    protocol?: string
    token?: string
    due_at?: string
    hotel_name?: string
  }
  if (!res.ok || !res.request_id || !res.token) {
    const e = ERRORS[res.error ?? ''] ?? { status: 400, message: 'Não foi possível registrar.' }
    return NextResponse.json({ ok: false, error: e.message }, { status: e.status })
  }

  const firstName = name.split(' ')[0]
  const link = `${appUrl()}/privacy/request/verify?token=${encodeURIComponent(res.token)}`
  const sent = await sendGuestMessage(hotel, {
    channel: 'email',
    to: { email, name },
    subject: `Confirme sua solicitação de privacidade · ${res.protocol}`,
    body: [
      `Olá, ${firstName}.`,
      '',
      `Recebemos sua solicitação ${res.protocol} no ${res.hotel_name}.`,
      'Para confirmar que é você, abra o link abaixo em até 72 horas:',
      '',
      link,
      '',
      'Respondemos em até 15 dias, como prevê a LGPD (Art. 19).',
      'Se não foi você, ignore esta mensagem.',
    ].join('\n'),
    logToInbox: false,
  }).catch(() => ({ ok: false as const, error: 'Falha no envio.' }))

  await svc.rpc('privacy_request_mark_verification', {
    p_request_id: res.request_id,
    p_sent: sent.ok,
    p_detail: sent.ok
      ? sent.simulated
        ? 'Link de verificação gerado em modo demonstração (mensageria sem credenciais). Confira a identidade pela equipe.'
        : null
      : `E-mail não enviado (${sent.error}). Confira a identidade pela equipe.`,
  })

  return NextResponse.json({
    ok: true,
    protocol: res.protocol,
    due_at: res.due_at,
    hotel_name: res.hotel_name,
    verification: sent.ok && !sent.simulated ? 'sent' : 'manual',
  })
}
