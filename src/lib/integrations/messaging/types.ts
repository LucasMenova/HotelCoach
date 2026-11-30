/**
 * Tipos da inbox compartilhados entre UI e servidor (sem segredos).
 * Espelham o JSON devolvido pelas RPCs inbox_* (migration 107).
 */

export type InboxChannel = 'whatsapp' | 'email' | 'sms'
export type InboxDirection = 'inbound' | 'outbound'
export type InboxMessageStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'received'

export type InboxConversation = {
  id: string
  channel: InboxChannel
  contact_name: string | null
  contact_phone: string | null
  contact_email: string | null
  guest_id: string | null
  guest_name: string | null
  guest_phone: string | null
  guest_email: string | null
  reservation_id: string | null
  reservation_code: string | null
  reservation_status: string | null
  check_in_date: string | null
  check_out_date: string | null
  room_number: string | null
  subject: string | null
  status: 'open' | 'closed'
  assigned_to: string | null
  assigned_name: string | null
  unread_count: number
  last_message_at: string | null
  last_message_preview: string | null
  last_direction: InboxDirection | null
  last_inbound_at: string | null
  last_status: InboxMessageStatus | null
  window_open: boolean
  window_expires_at: string | null
  created_at: string
}

export type InboxMessage = {
  id: string
  direction: InboxDirection
  channel: InboxChannel
  subject: string | null
  body: string
  template_name: string | null
  status: InboxMessageStatus
  simulated: boolean
  provider: string | null
  provider_message_id: string | null
  error_message: string | null
  sent_by: string | null
  sent_by_name: string | null
  created_at: string
  sent_at: string | null
  delivered_at: string | null
  read_at: string | null
  failed_at: string | null
}

export type InboxCounts = {
  open: number
  closed: number
  unread_conversations: number
  unread_messages: number
  awaiting_reply: number
  whatsapp: number
  email: number
  sms: number
  mine: number
  unassigned: number
}

export type InboxListResponse = {
  items: InboxConversation[]
  counts: InboxCounts
  me: string | null
}

export type InboxThreadResponse =
  | { ok: true; conversation: InboxConversation; messages: InboxMessage[] }
  | { ok: false; error: string }

export type InboxTemplate = {
  id: string
  kind: string
  channel: string
  language: string
  subject: string | null
  body: string
  provider_template_name: string | null
  provider_template_language: string | null
}

export type InboxAssignee = { id: string; name: string; role: string; staff_role: string | null }

export type InboxSummary = {
  open: number
  unread_conversations: number
  unread_messages: number
  awaiting_reply: number
  mine: number
  oldest_waiting_at: string | null
  latest: InboxConversation[]
}

export type ChannelReadiness = {
  /** Credenciais salvas: envio real. false = modo demonstração (simulado). */
  live: boolean
  provider: string | null
  status: 'disconnected' | 'pending' | 'connected' | 'error' | null
  /** Provedor salvo mas sem envio direto neste servidor (ex.: SMTP). */
  unsupported?: boolean
}

export type MessagingStatus = {
  channels: Record<InboxChannel, ChannelReadiness>
  ai: { available: boolean }
}

export type InboxSendResponse =
  | { ok: true; message_id: string; conversation_id: string | null; channel: InboxChannel; simulated: boolean }
  | { ok: false; error: string; code?: string; conversation_id?: string | null }
