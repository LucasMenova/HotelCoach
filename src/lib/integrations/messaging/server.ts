/**
 * CONTRATO de mensagens ao hóspede — usado por inbox, confirmação de
 * reserva, pré-chegada, portal, quiosque e campanhas. SOMENTE servidor.
 *
 * Implementação: agente de Mensageria (substitui o corpo de sendGuestMessage,
 * mantendo assinatura e tipos). Credenciais em property_integrations
 * (messaging_whatsapp / messaging_email / messaging_sms).
 */
import 'server-only'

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

export async function sendGuestMessage(propertyId: string, input: GuestMessageInput): Promise<GuestMessageResult> {
  void propertyId
  void input
  return { ok: false, error: 'Mensageria ainda não implementada.', code: 'not_configured' }
}
