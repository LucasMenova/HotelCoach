'use client'

/**
 * Conversas do hóspede no detalhe da reserva (ou do hóspede): últimas
 * mensagens, resposta rápida e atalho para a inbox. Persiste pelas mesmas
 * rotas da inbox (/api/inbox/send → sendGuestMessage).
 *
 * Uso: <ReservationInbox reservationId={res.id} />
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import toast from 'react-hot-toast'
import { ArrowRight, Loader2, MessagesSquare, Send } from 'lucide-react'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import type {
  InboxConversation,
  InboxListResponse,
  InboxMessage,
  InboxSendResponse,
  InboxThreadResponse,
} from '@/lib/integrations/messaging/types'
import { CHANNEL_LABEL, ChannelIcon, DeliveryIcon, fmtListTime } from './inbox-ui'

export function ReservationInbox({ reservationId, className }: { reservationId: string; className?: string }) {
  const { currentProperty, loading: propertyLoading } = useProperty()
  const propertyId = currentProperty?.id
  const { tt } = useTheme()
  const [loading, setLoading] = useState(true)
  const [conversations, setConversations] = useState<InboxConversation[]>([])
  const [messages, setMessages] = useState<InboxMessage[]>([])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('inbox_list', {
        p_property_id: propertyId,
        p_reservation_id: reservationId,
        p_status: 'all',
      })
      const items = !error && data ? (data as InboxListResponse).items : []
      setConversations(items)
      if (items[0]) {
        const t = await supabase.rpc('inbox_thread', { p_property_id: propertyId, p_conversation_id: items[0].id })
        const r = t.data as InboxThreadResponse | null
        setMessages(r?.ok ? r.messages.slice(-4) : [])
      } else {
        setMessages([])
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, reservationId])

  useEffect(() => {
    if (propertyLoading) return
    if (!propertyId) {
      setLoading(false)
      return
    }
    void load()
  }, [load, propertyId, propertyLoading])

  const main = conversations[0] ?? null

  const send = async () => {
    const body = text.trim()
    if (!body || !propertyId || sending) return
    setSending(true)
    try {
      const res = await fetch('/api/inbox/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          channel: main?.channel ?? 'auto',
          body,
          conversation_id: main?.id ?? null,
          reservation_id: main ? null : reservationId,
        }),
      })
      const json = (await res.json().catch(() => ({ ok: false, error: '' }))) as InboxSendResponse
      if (json.ok) {
        toast.success(json.simulated ? tt('inbox.sentDemo', 'Registrada em modo demonstração.') : tt('inbox.sent', 'Mensagem enviada.'))
        setText('')
      } else {
        toast.error(json.error || tt('inbox.sendError', 'Não foi possível enviar. Tente de novo em um momento.'))
      }
      await load()
    } finally {
      setSending(false)
    }
  }

  return (
    <section className={cn('card-luxury p-5 space-y-4', className)} aria-label={tt('inbox.guestConversations', 'Conversas com o hóspede')}>
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-full glass-subtle text-sage-500">
          <MessagesSquare size={16} strokeWidth={1.5} />
        </span>
        <div className="flex-1 min-w-0">
          <p className="kicker">{tt('nav.inbox', 'Inbox')}</p>
          <h3 className="font-display text-[17px] text-ink-700 leading-tight">{tt('inbox.guestConversations', 'Conversas com o hóspede')}</h3>
        </div>
        <Link
          href={main ? `/manager/inbox?c=${encodeURIComponent(main.id)}` : `/manager/inbox?reservation=${encodeURIComponent(reservationId)}`}
          className="cc-btn-ghost !py-1.5 !px-3 !text-xs"
        >
          {tt('inbox.openInbox', 'Abrir')}
          <ArrowRight size={12} strokeWidth={1.5} />
        </Link>
      </div>

      {loading ? (
        <div className="space-y-2">
          <div className="h-10 rounded-[14px] skeleton-shimmer" />
          <div className="h-10 w-2/3 ml-auto rounded-[14px] skeleton-shimmer" />
        </div>
      ) : (
        <>
          {conversations.length > 1 ? (
            <div className="flex flex-wrap gap-1.5">
              {conversations.map((c) => (
                <Link
                  key={c.id}
                  href={`/manager/inbox?c=${encodeURIComponent(c.id)}`}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-ink-500 border border-[color:var(--glass-border-soft)] hover:text-ink-700"
                >
                  <ChannelIcon channel={c.channel} size={11} />
                  {CHANNEL_LABEL[c.channel]} · {fmtListTime(c.last_message_at)}
                  {c.unread_count > 0 ? <span className="font-mono text-clay-500">· {c.unread_count}</span> : null}
                </Link>
              ))}
            </div>
          ) : null}

          {messages.length ? (
            <div className="space-y-2">
              {messages.map((m) => {
                const mine = m.direction === 'outbound'
                return (
                  <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
                    <div
                      className={cn(
                        'max-w-[85%] px-3 py-2 text-[13px] leading-relaxed border',
                        mine
                          ? 'rounded-[16px] rounded-br-[6px] text-marfim-50 border-white/15 bg-gradient-to-b from-sage-500/95 to-sage-600/95'
                          : 'rounded-[16px] rounded-bl-[6px] text-ink-700 bg-white/60 dark:bg-white/[0.07] border-white/75 dark:border-white/10',
                      )}
                    >
                      <p className="whitespace-pre-wrap break-words line-clamp-4">{m.body}</p>
                      <p className={cn('mt-0.5 flex items-center justify-end gap-1 font-mono text-[10px]', mine ? 'text-marfim-100/75' : 'text-ink-400')}>
                        {m.simulated ? <span>{tt('inbox.simulated', 'simulada')} ·</span> : null}
                        {fmtListTime(m.created_at)}
                        {mine ? <DeliveryIcon status={m.status} /> : null}
                      </p>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="text-sm text-ink-400">{tt('inbox.noConversationYet', 'Nenhuma conversa com este hóspede.')}</p>
          )}

          <div className="flex items-end gap-2 rounded-[22px] pl-3.5 pr-1 py-1 bg-white/55 dark:bg-white/[0.06] border border-white/75 dark:border-white/10 focus-within:border-clay-400/50">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  void send()
                }
              }}
              rows={1}
              placeholder={main ? `${tt('inbox.replyVia', 'Responder por')} ${CHANNEL_LABEL[main.channel]}` : tt('inbox.placeholder', 'Escreva uma mensagem')}
              aria-label={tt('inbox.message', 'Mensagem')}
              style={{ resize: 'none', maxHeight: 120 }}
              className="flex-1 min-w-0 py-2 text-sm text-ink-700 placeholder:text-ink-400 !bg-transparent !border-0 !shadow-none !outline-none"
            />
            <button
              type="button"
              onClick={() => void send()}
              disabled={sending || !text.trim()}
              aria-label={tt('inbox.send', 'Enviar')}
              className="cc-btn-secondary !p-0 w-9 h-9 shrink-0"
            >
              {sending ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Send size={14} strokeWidth={1.5} />}
            </button>
          </div>
        </>
      )}
    </section>
  )
}

export default ReservationInbox
