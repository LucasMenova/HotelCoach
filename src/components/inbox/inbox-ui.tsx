'use client'

/**
 * Peças visuais da inbox do hóspede (Design System v3 · Liquid Glass),
 * compartilhadas entre /manager/inbox, o card do painel e o painel da
 * reserva.
 */
import Link from 'next/link'
import { AlertCircle, Check, CheckCheck, Clock, Mail, MessageCircle, Smartphone } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { InboxChannel, InboxConversation, InboxMessageStatus } from '@/lib/integrations/messaging/types'

export const CHANNEL_LABEL: Record<InboxChannel, string> = {
  whatsapp: 'WhatsApp',
  email: 'E-mail',
  sms: 'SMS',
}

export function ChannelIcon({ channel, size = 14, className }: { channel: InboxChannel; size?: number; className?: string }) {
  const Cmp = channel === 'email' ? Mail : channel === 'sms' ? Smartphone : MessageCircle
  return <Cmp size={size} strokeWidth={1.5} className={className} aria-hidden />
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter((p) => p && !/^(e|da|de|do|dos|das)$/i.test(p))
  if (!parts.length) return '·'
  return ((parts[0][0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '')).toUpperCase()
}

export function GuestAvatar({ name, channel, size = 40 }: { name: string | null; channel?: InboxChannel; size?: number }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <span
        className="flex h-full w-full items-center justify-center rounded-full font-display text-sage-600 bg-sage-500/10 border border-sage-500/20"
        style={{ fontSize: Math.round(size * 0.36) }}
        aria-hidden
      >
        {initials(name)}
      </span>
      {channel ? (
        <span className="absolute -bottom-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-bone-50 dark:bg-ink-700 border border-[color:var(--glass-border-soft)] text-ink-500">
          <ChannelIcon channel={channel} size={10} />
        </span>
      ) : null}
    </span>
  )
}

const TZ = 'America/Sao_Paulo'

function dayKey(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: TZ })
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ })
}

/** Hora para hoje, "ontem", ou dd/mm. */
export function fmtListTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  const now = new Date()
  const yesterday = new Date(now.getTime() - 86400000)
  if (dayKey(d) === dayKey(now)) return fmtTime(iso)
  if (dayKey(d) === dayKey(yesterday)) return 'ontem'
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: TZ })
}

export function fmtDayLabel(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (dayKey(d) === dayKey(now)) return 'Hoje'
  if (dayKey(d) === dayKey(new Date(now.getTime() - 86400000))) return 'Ontem'
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short', timeZone: TZ })
}

export function sameDay(a: string, b: string): boolean {
  return dayKey(new Date(a)) === dayKey(new Date(b))
}

export function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const [y, m, d] = iso.slice(0, 10).split('-')
  return y && m && d ? `${d}/${m}` : iso
}

/** "hospedado · quarto 301", "chega 02/12", "saiu 29/11". */
export function stayLabel(c: Pick<InboxConversation, 'reservation_status' | 'check_in_date' | 'check_out_date' | 'room_number'>): string {
  const room = c.room_number ? ` · quarto ${c.room_number}` : ''
  switch (c.reservation_status) {
    case 'checked_in':
      return `hospedado${room}`
    case 'confirmed':
    case 'tentative':
      return `chega ${fmtShortDate(c.check_in_date)}${room}`
    case 'checked_out':
      return `saiu ${fmtShortDate(c.check_out_date)}`
    case 'no_show':
      return 'no-show'
    default:
      return c.check_in_date ? `${fmtShortDate(c.check_in_date)} → ${fmtShortDate(c.check_out_date)}` : ''
  }
}

const STATUS_LABEL: Record<InboxMessageStatus, string> = {
  queued: 'na fila',
  sent: 'enviada',
  delivered: 'entregue',
  read: 'lida',
  failed: 'falhou',
  received: 'recebida',
}

export function DeliveryIcon({ status, className }: { status: InboxMessageStatus; className?: string }) {
  const label = STATUS_LABEL[status]
  if (status === 'queued') return <Clock size={12} strokeWidth={1.5} className={className} aria-label={label} />
  if (status === 'sent') return <Check size={12} strokeWidth={1.5} className={className} aria-label={label} />
  if (status === 'delivered') return <CheckCheck size={12} strokeWidth={1.5} className={className} aria-label={label} />
  if (status === 'read')
    return <CheckCheck size={12} strokeWidth={1.5} className={cn(className, 'text-sage-200')} aria-label={label} />
  if (status === 'failed') return <AlertCircle size={12} strokeWidth={1.5} className={className} aria-label={label} />
  return null
}

export function deliveryLabel(status: InboxMessageStatus): string {
  return STATUS_LABEL[status]
}

/** Prévia do bloco de conversa usado em listas compactas (painel, reserva). */
export function ConversationRow({
  c,
  href,
  compact = false,
}: {
  c: InboxConversation
  href: string
  compact?: boolean
}) {
  const name = c.contact_name ?? c.guest_name ?? c.contact_phone ?? c.contact_email ?? 'Hóspede'
  return (
    <Link
      href={href}
      className="group flex items-start gap-3 rounded-[16px] px-2.5 py-2.5 hover:bg-white/45 dark:hover:bg-white/[0.05] transition-colors duration-mh-fast ease-mh"
    >
      <GuestAvatar name={name} channel={c.channel} size={compact ? 34 : 38} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className={cn('truncate text-sm text-ink-700', c.unread_count > 0 ? 'font-semibold' : 'font-medium')}>
            {name}
          </span>
          <span className="mono-label !text-[10px] shrink-0">{fmtListTime(c.last_message_at)}</span>
        </span>
        <span className="mt-0.5 flex items-center justify-between gap-2">
          <span className={cn('truncate text-xs', c.unread_count > 0 ? 'text-ink-600' : 'text-ink-400')}>
            {c.last_direction === 'outbound' ? 'Você: ' : ''}
            {c.last_message_preview ?? 'Sem mensagens'}
          </span>
          {c.unread_count > 0 ? (
            <span className="cc-badge-attention !px-1.5 !py-0 min-w-[20px] h-[20px] justify-center !text-[10px] font-mono tabular-nums">
              {c.unread_count}
            </span>
          ) : null}
        </span>
      </span>
    </Link>
  )
}
