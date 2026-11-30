/**
 * CONTRATO de mensagens ao hóspede — usado por inbox, confirmação de
 * reserva, pré-chegada, portal, quiosque e campanhas. SOMENTE servidor.
 *
 * Implementação: agente de Mensageria. Credenciais em property_integrations
 * (messaging_whatsapp / messaging_email / messaging_sms).
 *
 * Comportamento:
 *   • channel 'auto' escolhe pelo dado disponível: WhatsApp (telefone) →
 *     e-mail → SMS, preferindo canais com credenciais.
 *   • Com credenciais: chamada HTTP real ao provedor (adapters.server.ts).
 *   • Sem credenciais: envio simulado (simulated: true), registrado e
 *     rotulado na inbox como "modo demonstração". A regra da janela de 24h
 *     do WhatsApp é aplicada também no modo simulado.
 *   • Toda tentativa que chega ao provedor (ou à simulação) é registrada na
 *     inbox (inbox_log_outbound) e, com reserva, em reservation_communications.
 *     Erros de validação (sem destinatário, corpo vazio) não são registrados.
 */
import 'server-only'
import { randomUUID } from 'crypto'
import { getServiceClient } from '@/lib/supabase'
import { getPropertyIntegration, isUsable, setIntegrationStatus, type PropertyIntegration } from '../credentials.server'
import type { IntegrationKind } from '../registry'
import { sendResendEmail, sendWhatsApp, sendZenviaSms, type AdapterResult } from './adapters.server'
import { normalizeEmail, normalizePhone } from './contact'
import { renderGuestEmailHtml } from './email-html'
import type { ChannelReadiness, MessagingStatus } from './types'

export type MessageChannel = 'whatsapp' | 'email' | 'sms' | 'auto'

export type GuestMessageInput = {
  channel: MessageChannel
  to: { phone?: string; email?: string; name?: string }
  subject?: string // e-mail
  body: string // texto simples; e-mail recebe versão HTML gerada
  /** Template aprovado (WhatsApp ativo fora da janela de 24h). */
  template?: { name: string; language?: string; variables?: string[] }
  reservationId?: string
  guestId?: string
  /** Registrar na inbox (default true). */
  logToInbox?: boolean
}

export type GuestMessageResult =
  | { ok: true; messageId: string; channel: Exclude<MessageChannel, 'auto'>; simulated: boolean }
  | { ok: false; error: string; code?: 'not_configured' | 'provider_error' | 'invalid' }

type Channel = Exclude<MessageChannel, 'auto'>

/** Opções internas da inbox/fila (não fazem parte do contrato público). */
export type SendOptions = {
  /** profiles.id de quem enviou (null = automação). */
  actorProfileId?: string | null
  /** Conversa já conhecida (mesmo canal). */
  conversationId?: string | null
  /** Linha de reservation_communications que está sendo despachada. */
  communicationId?: string | null
  /** reservation_communications.kind (default 'manual'). */
  kind?: string
  /** Não simular: falha com not_configured se o canal não tiver credenciais. */
  requireLive?: boolean
}

export type SendOutcome = GuestMessageResult & {
  conversationId?: string | null
  communicationId?: string | null
  /** ID da mensagem registrada mesmo quando o envio falhou. */
  loggedMessageId?: string | null
}

const KIND_BY_CHANNEL: Record<Channel, IntegrationKind> = {
  whatsapp: 'messaging_whatsapp',
  email: 'messaging_email',
  sms: 'messaging_sms',
}

/** Provedores com envio implementado neste servidor. */
const SUPPORTED_PROVIDERS: Record<Channel, string[]> = {
  whatsapp: ['meta_cloud'],
  email: ['resend'],
  sms: ['zenvia'],
}

type Integrations = Record<Channel, PropertyIntegration | null>

async function loadIntegrations(propertyId: string): Promise<Integrations> {
  const [whatsapp, email, sms] = await Promise.all([
    getPropertyIntegration(propertyId, 'messaging_whatsapp'),
    getPropertyIntegration(propertyId, 'messaging_email'),
    getPropertyIntegration(propertyId, 'messaging_sms'),
  ])
  return { whatsapp, email, sms }
}

function readiness(i: PropertyIntegration | null, channel: Channel): ChannelReadiness {
  const live = isUsable(i)
  return {
    live,
    provider: i?.provider ?? null,
    status: i?.status ?? null,
    unsupported: live && !SUPPORTED_PROVIDERS[channel].includes(i!.provider),
  }
}

/** Estado dos canais e da IA para a UI (sem segredos). */
export async function getMessagingStatus(propertyId: string): Promise<MessagingStatus> {
  const [integrations, ai] = await Promise.all([
    loadIntegrations(propertyId),
    getPropertyIntegration(propertyId, 'ai'),
  ])
  return {
    channels: {
      whatsapp: readiness(integrations.whatsapp, 'whatsapp'),
      email: readiness(integrations.email, 'email'),
      sms: readiness(integrations.sms, 'sms'),
    },
    ai: { available: isUsable(ai) || !!process.env.ANTHROPIC_API_KEY },
  }
}

function pickChannel(input: GuestMessageInput, integrations: Integrations): Channel | null {
  const hasPhone = !!normalizePhone(input.to.phone)
  const hasEmail = !!normalizeEmail(input.to.email)
  if (input.channel !== 'auto') return input.channel
  const candidates: Channel[] = []
  if (hasPhone) candidates.push('whatsapp')
  if (hasEmail) candidates.push('email')
  if (hasPhone) candidates.push('sms')
  return candidates.find((c) => isUsable(integrations[c])) ?? candidates[0] ?? null
}

async function hotelName(propertyId: string): Promise<string> {
  try {
    const { data } = await getServiceClient().from('properties').select('name').eq('id', propertyId).maybeSingle()
    return (data?.name as string | undefined) ?? 'Hotel'
  } catch {
    return 'Hotel'
  }
}

async function whatsappWindowOpen(propertyId: string, phoneKey: string): Promise<boolean> {
  try {
    const { data } = await getServiceClient()
      .from('inbox_conversations')
      .select('last_inbound_at')
      .eq('property_id', propertyId)
      .eq('channel', 'whatsapp')
      .eq('contact_key', phoneKey)
      .maybeSingle()
    const at = data?.last_inbound_at ? new Date(data.last_inbound_at as string).getTime() : 0
    return at > Date.now() - 24 * 60 * 60 * 1000
  } catch {
    return true // sem como verificar: não bloqueia a simulação
  }
}

export async function sendGuestMessage(propertyId: string, input: GuestMessageInput): Promise<GuestMessageResult> {
  const { conversationId, communicationId, loggedMessageId, ...result } = await sendGuestMessageAs(propertyId, input)
  void conversationId
  void communicationId
  void loggedMessageId
  return result as GuestMessageResult
}

/** sendGuestMessage com contexto da inbox (autor, conversa, item da fila). */
export async function sendGuestMessageAs(
  propertyId: string,
  input: GuestMessageInput,
  opts: SendOptions = {},
): Promise<SendOutcome> {
  const body = (input.body ?? '').trim()
  if (!propertyId) return { ok: false, code: 'invalid', error: 'Propriedade não informada.' }
  if (!body && !input.template) return { ok: false, code: 'invalid', error: 'Mensagem vazia.' }

  let integrations: Integrations
  try {
    integrations = await loadIntegrations(propertyId)
  } catch {
    return { ok: false, code: 'provider_error', error: 'Servidor sem acesso às integrações (SUPABASE_SECRET_KEY).' }
  }

  const channel = pickChannel(input, integrations)
  if (!channel) return { ok: false, code: 'invalid', error: 'Hóspede sem telefone ou e-mail.' }

  const phone = channel === 'email' ? null : normalizePhone(input.to.phone)
  const email = channel === 'email' ? normalizeEmail(input.to.email) : null
  if (channel !== 'email' && !phone) return { ok: false, code: 'invalid', error: 'Telefone do hóspede ausente ou inválido.' }
  if (channel === 'email' && !email) return { ok: false, code: 'invalid', error: 'E-mail do hóspede ausente ou inválido.' }

  const integration = integrations[channel]
  const live = isUsable(integration)
  if (opts.requireLive && !live) {
    return { ok: false, code: 'not_configured', error: 'Canal sem credenciais. Conecte em Integrações.' }
  }

  const name = input.to.name?.trim() || undefined
  const subjectFallback = channel === 'email' ? await hotelName(propertyId) : ''
  const subject = channel === 'email' ? input.subject?.trim() || subjectFallback : input.subject?.trim()
  const text = body || `[template ${input.template?.name ?? ''}]`

  // ─── Envio (real ou simulado) ──────────────────────────────────────
  let outcome: AdapterResult
  let provider: string
  let simulated = false

  if (!live) {
    simulated = true
    provider = 'demo'
    if (channel === 'whatsapp' && !input.template && !(await whatsappWindowOpen(propertyId, phone!))) {
      outcome = { ok: false, providerCode: '131047', error: 'Fora da janela de 24h do WhatsApp (131047). Use um template aprovado.' }
    } else {
      outcome = { ok: true, providerMessageId: `sim_${randomUUID()}` }
    }
  } else {
    provider = integration!.provider
    if (!SUPPORTED_PROVIDERS[channel].includes(provider)) {
      outcome = {
        ok: false,
        error: channel === 'email'
          ? 'Envio por SMTP ainda não está disponível. Conecte o Resend em Integrações.'
          : `Provedor ${provider} sem envio direto neste servidor.`,
      }
    } else if (channel === 'whatsapp') {
      outcome = await sendWhatsApp(integration!, { to: phone!, body: text, template: input.template })
    } else if (channel === 'email') {
      const hotel = await hotelName(propertyId)
      outcome = await sendResendEmail(integration!, {
        to: email!,
        toName: name,
        subject: subject || hotel,
        html: renderGuestEmailHtml({ hotelName: hotel, subject: subject || hotel, body: text }),
        text,
        fromNameFallback: hotel,
        idempotencyKey: opts.communicationId ? `comm-${opts.communicationId}` : randomUUID(),
      })
    } else {
      outcome = await sendZenviaSms(integration!, { to: phone!, body: text })
    }

    // Saúde da integração a partir do uso real.
    const kind = KIND_BY_CHANNEL[channel]
    if (outcome.ok && integration!.status !== 'connected') {
      await setIntegrationStatus(propertyId, kind, 'connected', null).catch(() => {})
    } else if (!outcome.ok && outcome.authError) {
      await setIntegrationStatus(propertyId, kind, 'error', outcome.error).catch(() => {})
    }
  }

  // ─── Registro na inbox ─────────────────────────────────────────────
  let messageId: string | null = null
  let conversationId: string | null = null
  let communicationId: string | null = null
  if (input.logToInbox !== false) {
    try {
      const { data, error } = await getServiceClient().rpc('inbox_log_outbound', {
        p_property_id: propertyId,
        p_channel: channel,
        p_phone: channel === 'email' ? null : `+${phone}`,
        p_email: email,
        p_name: name ?? null,
        p_subject: subject || null,
        p_body: text,
        p_template_name: input.template?.name ?? null,
        p_reservation_id: input.reservationId ?? null,
        p_guest_id: input.guestId ?? null,
        p_status: outcome.ok ? 'sent' : 'failed',
        p_provider: provider,
        p_provider_message_id: outcome.ok ? outcome.providerMessageId : null,
        p_simulated: simulated,
        p_error: outcome.ok ? null : outcome.error,
        p_actor: opts.actorProfileId ?? null,
        p_kind: opts.kind ?? 'manual',
        p_communication_id: opts.communicationId ?? null,
        p_conversation_id: opts.conversationId ?? null,
      })
      if (!error && data) {
        const row = data as { message_id?: string; conversation_id?: string; communication_id?: string | null }
        messageId = row.message_id ?? null
        conversationId = row.conversation_id ?? null
        communicationId = row.communication_id ?? null
      } else if (error) {
        console.error('[messaging] inbox_log_outbound:', error.message)
      }
    } catch (e) {
      console.error('[messaging] inbox_log_outbound:', e instanceof Error ? e.message : e)
    }
  }

  if (!outcome.ok) {
    return {
      ok: false,
      code: 'provider_error',
      error: outcome.error,
      conversationId,
      communicationId,
      loggedMessageId: messageId,
    }
  }
  return {
    ok: true,
    messageId: messageId ?? outcome.providerMessageId,
    channel,
    simulated,
    conversationId,
    communicationId,
    loggedMessageId: messageId,
  }
}
