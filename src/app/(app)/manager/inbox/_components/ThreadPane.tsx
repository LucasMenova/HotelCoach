'use client'

/**
 * Painel da conversa: cabeçalho (hóspede, reserva, responsável, encerrar),
 * bolhas de vidro com status de entrega e composer com canal, modelos,
 * janela de 24h do WhatsApp e "Sugerir resposta" (Claude).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import toast from 'react-hot-toast'
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BedDouble,
  FileText,
  Info,
  Loader2,
  Lock,
  MailOpen,
  Send,
  Sparkles,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { fillTemplate, normalizePhone, type TemplateContext } from '@/lib/integrations/messaging/contact'
import type {
  InboxAssignee,
  InboxChannel,
  InboxConversation,
  InboxMessage,
  InboxSendResponse,
  InboxTemplate,
  MessagingStatus,
} from '@/lib/integrations/messaging/types'
import {
  CHANNEL_LABEL,
  ChannelIcon,
  DeliveryIcon,
  GuestAvatar,
  deliveryLabel,
  fmtDayLabel,
  fmtTime,
  sameDay,
  stayLabel,
} from '@/components/inbox/inbox-ui'

export type DraftTarget = {
  reservation_id: string
  reservation_code: string
  status: string
  check_in_date: string | null
  check_out_date: string | null
  guest_id: string
  guest_name: string
  phone: string | null
  email: string | null
}

type Props = {
  propertyId: string
  hotelName: string
  conversation: InboxConversation | null
  draft: DraftTarget | null
  messages: InboxMessage[]
  loading: boolean
  templates: InboxTemplate[]
  assignees: InboxAssignee[]
  status: MessagingStatus | null
  onBack: () => void
  onSent: (conversationId: string | null) => void
  onChanged: () => void
}

export function ThreadPane({
  propertyId,
  hotelName,
  conversation,
  draft,
  messages,
  loading,
  templates,
  assignees,
  status,
  onBack,
  onSent,
  onChanged,
}: Props) {
  const { tt } = useTheme()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)

  const phone = conversation ? conversation.contact_phone ?? conversation.guest_phone : draft?.phone ?? null
  const email = conversation ? conversation.contact_email ?? conversation.guest_email : draft?.email ?? null
  const name = conversation
    ? conversation.contact_name ?? conversation.guest_name ?? conversation.contact_phone ?? conversation.contact_email ?? 'Hóspede'
    : draft?.guest_name ?? 'Hóspede'

  const availableChannels = useMemo(() => {
    const list: InboxChannel[] = []
    if (normalizePhone(phone)) list.push('whatsapp')
    if (email) list.push('email')
    if (normalizePhone(phone)) list.push('sms')
    return list
  }, [phone, email])

  const defaultChannel: InboxChannel = conversation?.channel ?? availableChannels[0] ?? 'whatsapp'
  const [channel, setChannel] = useState<InboxChannel>(defaultChannel)
  const [text, setText] = useState('')
  const [subject, setSubject] = useState('')
  const [template, setTemplate] = useState<InboxTemplate | null>(null)
  const [sending, setSending] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  const [busy, setBusy] = useState(false)

  const key = conversation?.id ?? draft?.reservation_id ?? ''
  useEffect(() => {
    setChannel(conversation?.channel ?? availableChannels[0] ?? 'whatsapp')
    setText('')
    setTemplate(null)
    setSubject(conversation?.subject ? (/^re:/i.test(conversation.subject) ? conversation.subject : `Re: ${conversation.subject}`) : '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  useEffect(() => {
    const el = scrollerRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, key])

  const tctx: TemplateContext = {
    guestName: name,
    hotelName,
    checkIn: conversation?.check_in_date ?? draft?.check_in_date ?? null,
    checkOut: conversation?.check_out_date ?? draft?.check_out_date ?? null,
    reservationCode: conversation?.reservation_code ?? draft?.reservation_code ?? null,
  }

  const channelTemplates = templates.filter(
    (t) => t.channel === channel || (channel === 'sms' && t.channel === 'whatsapp' && !t.provider_template_name),
  )
  const isMetaTemplate = channel === 'whatsapp' && !!template?.provider_template_name
  const windowOpen = channel === 'whatsapp' && conversation?.channel === 'whatsapp' && conversation.window_open
  const readiness = status?.channels[channel]
  const demo = readiness ? !readiness.live || !!readiness.unsupported : false

  const applyTemplate = (id: string) => {
    const t = templates.find((x) => x.id === id) ?? null
    setTemplate(t)
    if (!t) return
    setText(fillTemplate(t.body, tctx))
    if (channel === 'email' && t.subject) setSubject(fillTemplate(t.subject, tctx))
    requestAnimationFrame(() => textRef.current?.focus())
  }

  const send = async () => {
    if (sending) return
    const body = text.trim()
    if (!body && !isMetaTemplate) return
    if (!conversation && !draft) return
    setSending(true)
    try {
      const res = await fetch('/api/inbox/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          channel,
          body,
          subject: channel === 'email' ? subject.trim() || undefined : undefined,
          conversation_id: conversation?.id ?? null,
          reservation_id: conversation ? null : draft?.reservation_id ?? null,
          template_id: isMetaTemplate ? template?.id : null,
        }),
      })
      const json = (await res.json().catch(() => ({ ok: false, error: '' }))) as InboxSendResponse
      if (json.ok) {
        toast.success(json.simulated ? tt('inbox.sentDemo', 'Registrada em modo demonstração.') : tt('inbox.sent', 'Mensagem enviada.'))
        setText('')
        setTemplate(null)
        onSent(json.conversation_id)
      } else {
        toast.error(json.error || tt('inbox.sendError', 'Não foi possível enviar. Tente de novo em um momento.'))
        onSent(json.conversation_id ?? conversation?.id ?? null)
      }
    } catch {
      toast.error(tt('inbox.sendError', 'Não foi possível enviar. Tente de novo em um momento.'))
    } finally {
      setSending(false)
    }
  }

  const suggest = async () => {
    if (!conversation || suggesting) return
    setSuggesting(true)
    try {
      const res = await fetch('/api/inbox/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_id: propertyId, conversation_id: conversation.id }),
      })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; suggestion?: string; error?: string }
      if (json.ok && json.suggestion) {
        setTemplate(null)
        setText(json.suggestion)
        requestAnimationFrame(() => textRef.current?.focus())
      } else {
        toast.error(json.error && json.error !== 'ai_unavailable' ? json.error : tt('inbox.suggestError', 'Sugestão indisponível agora.'))
      }
    } catch {
      toast.error(tt('inbox.suggestError', 'Sugestão indisponível agora.'))
    } finally {
      setSuggesting(false)
    }
  }

  const conversationDemo =
    !!conversation && !!status && (!status.channels[conversation.channel].live || !!status.channels[conversation.channel].unsupported)

  const simulateReply = async () => {
    if (!conversation || busy) return
    setBusy(true)
    try {
      const res = await fetch('/api/inbox/simulate-inbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_id: propertyId, conversation_id: conversation.id }),
      })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (json.ok) onChanged()
      else toast.error(json.error || tt('inbox.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
    } finally {
      setBusy(false)
    }
  }

  const rpc = async (fn: string, args: Record<string, unknown>, okMsg: string) => {
    if (!conversation) return
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc(fn, { p_property_id: propertyId, p_conversation_id: conversation.id, ...args })
      if (error || (data && (data as { ok?: boolean }).ok === false)) {
        toast.error(tt('inbox.saveError', 'Não foi possível salvar. Tente de novo em um momento.'))
        return
      }
      toast.success(okMsg)
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  if (!conversation && !draft && loading) {
    return (
      <div className="flex-1 p-5 space-y-3" aria-busy="true">
        <div className="h-10 w-1/2 rounded-full skeleton-shimmer" />
        {[0, 1, 2].map((i) => (
          <div key={i} className={cn('h-14 rounded-[20px] skeleton-shimmer', i % 2 ? 'ml-auto w-2/3' : 'w-1/2')} />
        ))}
      </div>
    )
  }

  if (!conversation && !draft) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <span className="w-16 h-16 rounded-full flex items-center justify-center text-sage-600 bg-sage-500/10 border border-sage-500/20">
          <MailOpen size={26} strokeWidth={1.5} />
        </span>
        <p className="font-display text-[26px] text-ink-700 mt-5">{tt('inbox.pick', 'Escolha uma conversa.')}</p>
        <p className="text-sm text-ink-400 max-w-xs mt-2">
          {tt('inbox.pickHint', 'WhatsApp, e-mail e SMS dos hóspedes chegam aqui, ligados à reserva.')}
        </p>
        <p className="mono-label mt-4">/ busca · n nova conversa</p>
      </div>
    )
  }

  const reservationId = conversation?.reservation_id ?? draft?.reservation_id ?? null
  const reservationCode = conversation?.reservation_code ?? draft?.reservation_code ?? null
  const stay = conversation
    ? stayLabel(conversation)
    : draft
      ? stayLabel({ reservation_status: draft.status, check_in_date: draft.check_in_date, check_out_date: draft.check_out_date, room_number: null })
      : ''

  return (
    <>
      {/* Cabeçalho */}
      <div className="px-3 sm:px-4 py-3 border-b border-[color:var(--glass-border-soft)] flex items-center gap-3 bg-white/20 dark:bg-white/[0.02]">
        <button
          type="button"
          onClick={onBack}
          className="md:hidden w-9 h-9 rounded-full flex items-center justify-center text-ink-600 hover:bg-white/40 dark:hover:bg-white/[0.06] transition-colors"
          aria-label={tt('common.back', 'Voltar')}
        >
          <ArrowLeft size={18} strokeWidth={1.5} />
        </button>
        <GuestAvatar name={name} channel={conversation?.channel ?? channel} size={38} />
        <div className="flex-1 min-w-0">
          <div className="font-display text-[18px] leading-tight text-ink-700 truncate">{name}</div>
          <div className="mono-label !text-[10px] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="inline-flex items-center gap-1">
              <ChannelIcon channel={conversation?.channel ?? channel} size={11} />
              {conversation ? CHANNEL_LABEL[conversation.channel] : tt('inbox.newConversation', 'Nova conversa')}
            </span>
            {reservationCode && reservationId ? (
              <Link href={`/manager/reservations/${reservationId}`} className="inline-flex items-center gap-1 hover:text-clay-500 transition-colors">
                <BedDouble size={11} strokeWidth={1.5} />
                {reservationCode}
                {stay ? ` · ${stay}` : ''}
              </Link>
            ) : null}
          </div>
        </div>
        {conversation ? (
          <div className="flex items-center gap-1.5">
            <label className="sr-only" htmlFor="ibx-assignee">
              {tt('inbox.assignee', 'Responsável')}
            </label>
            <select
              id="ibx-assignee"
              className="input !py-1.5 !pl-3 !pr-8 !text-xs !rounded-full max-w-[150px] hidden sm:block"
              value={conversation.assigned_to ?? ''}
              disabled={busy}
              onChange={(e) =>
                rpc('inbox_assign', { p_profile_id: e.target.value || null }, e.target.value ? tt('inbox.assigned', 'Responsável definido.') : tt('inbox.unassigned', 'Responsável removido.'))
              }
            >
              <option value="">{tt('inbox.noAssignee', 'Sem responsável')}</option>
              {assignees.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name.split(' ')[0]}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={() => rpc('inbox_mark_unread', {}, tt('inbox.markedUnread', 'Marcada como não lida.'))}
              className="cc-btn-ghost !p-0 w-9 h-9"
              aria-label={tt('inbox.markUnread', 'Marcar como não lida')}
              title={tt('inbox.markUnread', 'Marcar como não lida')}
            >
              <MailOpen size={15} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                rpc(
                  'inbox_set_status',
                  { p_status: conversation.status === 'open' ? 'closed' : 'open' },
                  conversation.status === 'open' ? tt('inbox.closed', 'Conversa encerrada.') : tt('inbox.reopened', 'Conversa reaberta.'),
                )
              }
              className="cc-btn-secondary !py-1.5 !px-3 !text-xs"
            >
              {conversation.status === 'open' ? (
                <>
                  <Archive size={13} strokeWidth={1.5} />
                  <span className="hidden lg:inline">{tt('inbox.close', 'Encerrar')}</span>
                </>
              ) : (
                <>
                  <ArchiveRestore size={13} strokeWidth={1.5} />
                  <span className="hidden lg:inline">{tt('inbox.reopen', 'Reabrir')}</span>
                </>
              )}
            </button>
          </div>
        ) : null}
      </div>

      {/* Mensagens */}
      <div ref={scrollerRef} className="flex-1 overflow-y-auto px-3 sm:px-5 py-5 space-y-2.5" aria-live="polite">
        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className={cn('h-14 rounded-[20px] skeleton-shimmer', i % 2 ? 'ml-auto w-2/3' : 'w-1/2')} />
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-8">
            <p className="font-display text-[20px] text-ink-700">{tt('inbox.startConversation', 'Comece a conversa.')}</p>
            <p className="mono-label mt-2">
              {availableChannels.length ? availableChannels.map((c) => CHANNEL_LABEL[c]).join(' · ') : tt('inbox.noContact', 'hóspede sem contato')}
            </p>
          </div>
        ) : (
          messages.map((m, idx) => {
            const mine = m.direction === 'outbound'
            const showDay = idx === 0 || !sameDay(messages[idx - 1].created_at, m.created_at)
            return (
              <div key={m.id}>
                {showDay ? (
                  <div className="flex justify-center py-2">
                    <span className="mono-label !text-[10px] rounded-full px-3 py-1 bg-white/40 dark:bg-white/[0.05] border border-[color:var(--glass-border-soft)]">
                      {fmtDayLabel(m.created_at)}
                    </span>
                  </div>
                ) : null}
                <div className={cn('flex flex-col', mine ? 'items-end' : 'items-start')}>
                  <div
                    className={cn(
                      'max-w-[86%] sm:max-w-[72%] px-3.5 py-2.5 border',
                      mine
                        ? 'rounded-[20px] rounded-br-[8px] text-marfim-50 border-white/15 bg-gradient-to-b from-sage-500/95 to-sage-600/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_24px_-14px_rgba(15,51,56,0.75)]'
                        : 'rounded-[20px] rounded-bl-[8px] text-ink-700 bg-white/60 dark:bg-white/[0.07] border-white/75 dark:border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_8px_20px_-14px_rgba(14,42,51,0.35)] dark:shadow-[inset_0_1px_0_rgba(237,228,211,0.08)]',
                      m.status === 'failed' && 'opacity-80',
                    )}
                  >
                    {m.subject && m.channel === 'email' ? (
                      <div className={cn('font-mono text-[10.5px] tracking-[0.04em] mb-1 truncate', mine ? 'text-marfim-100/80' : 'text-ink-400')}>
                        {m.subject}
                      </div>
                    ) : null}
                    <div className="text-sm leading-relaxed whitespace-pre-wrap break-words">{m.body}</div>
                    <div
                      className={cn(
                        'mt-1 flex items-center justify-end gap-1.5 font-mono text-[10px] tracking-[0.04em] tabular-nums',
                        mine ? 'text-marfim-100/75' : 'text-ink-400',
                      )}
                    >
                      {m.template_name ? (
                        <span className="inline-flex items-center gap-0.5" title={tt('inbox.metaTemplate', 'Template aprovado')}>
                          <FileText size={10} strokeWidth={1.5} />
                          {m.template_name}
                        </span>
                      ) : null}
                      {m.simulated ? (
                        <span className="rounded-full px-1.5 border border-current opacity-70">{tt('inbox.simulated', 'simulada')}</span>
                      ) : null}
                      {mine && m.sent_by_name ? <span>{m.sent_by_name.split(' ')[0]}</span> : null}
                      <span>{fmtTime(m.created_at)}</span>
                      {mine ? (
                        <span title={deliveryLabel(m.status)} className="inline-flex">
                          <DeliveryIcon status={m.status} />
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {m.status === 'failed' && m.error_message ? (
                    <p className="mt-1 max-w-[86%] sm:max-w-[72%] text-[11px] text-status-alert-text bg-status-alert-soft rounded-[12px] px-2.5 py-1">
                      {m.error_message}
                    </p>
                  ) : null}
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* Composer */}
      <div className="px-3 sm:px-4 pb-3 sm:pb-4 pt-2 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <div role="radiogroup" aria-label={tt('inbox.channel', 'Canal')} className="flex gap-1 p-1 rounded-full bg-ink-700/[0.05] dark:bg-white/[0.05] border border-[color:var(--glass-border-soft)]">
            {(['whatsapp', 'email', 'sms'] as InboxChannel[]).map((c) => {
              const enabled = availableChannels.includes(c)
              return (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={channel === c}
                  disabled={!enabled}
                  onClick={() => {
                    setChannel(c)
                    setTemplate(null)
                  }}
                  title={enabled ? CHANNEL_LABEL[c] : tt('inbox.noContactFor', 'Sem contato para este canal')}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs transition-colors duration-mh-fast ease-mh',
                    channel === c ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                    !enabled && 'opacity-40 cursor-not-allowed hover:text-ink-400',
                  )}
                >
                  <ChannelIcon channel={c} size={12} />
                  {CHANNEL_LABEL[c]}
                </button>
              )
            })}
          </div>

          <label className="sr-only" htmlFor="ibx-template">
            {tt('inbox.templates', 'Modelos')}
          </label>
          <select
            id="ibx-template"
            className="input !py-1.5 !pl-3 !pr-8 !text-xs !rounded-full max-w-[200px]"
            value={template?.id ?? ''}
            onChange={(e) => {
              if (e.target.value) applyTemplate(e.target.value)
              else {
                setTemplate(null)
                setText('')
              }
            }}
          >
            <option value="">{channelTemplates.length ? tt('inbox.useTemplate', 'Usar modelo') : tt('inbox.noTemplates', 'Sem modelos')}</option>
            {channelTemplates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.provider_template_name ? `${t.provider_template_name} · aprovado` : t.subject || t.body.slice(0, 40)}
              </option>
            ))}
          </select>

          {status?.ai.available && conversation && messages.length > 0 ? (
            <button type="button" onClick={suggest} disabled={suggesting} className="cc-btn-ghost !py-1.5 !px-3 !text-xs">
              {suggesting ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Sparkles size={13} strokeWidth={1.5} />}
              {tt('inbox.suggest', 'Sugerir resposta')}
            </button>
          ) : null}

          {channel === 'whatsapp' ? (
            <span className={cn('ml-auto mono-label !text-[10px] inline-flex items-center gap-1', windowOpen ? 'text-sage-600' : 'text-status-attention-text')}>
              {windowOpen ? (
                <>janela 24h · até {fmtTime(conversation?.window_expires_at)}</>
              ) : (
                <>
                  <Lock size={10} strokeWidth={1.5} />
                  {tt('inbox.windowClosed', 'fora da janela 24h · use template aprovado')}
                </>
              )}
            </span>
          ) : null}
        </div>

        {demo ? (
          <div className="flex items-center gap-2 rounded-[14px] px-3 py-2 text-xs text-ink-500 bg-white/40 dark:bg-white/[0.04] border border-[color:var(--glass-border-soft)]">
            <Info size={13} strokeWidth={1.5} className="shrink-0 text-sage-500" />
            <span className="flex-1">
              {readiness?.unsupported
                ? tt('inbox.unsupported', 'Provedor salvo sem envio direto. Mensagens ficam registradas em modo demonstração.')
                : tt('inbox.demoMode', 'Modo demonstração — conecte em Integrações.')}
            </span>
            {conversationDemo ? (
              <button
                type="button"
                onClick={() => void simulateReply()}
                disabled={busy}
                className="underline hover:text-clay-500 shrink-0"
              >
                {tt('inbox.simulateReply', 'Simular resposta do hóspede')}
              </button>
            ) : null}
            <Link href="/manager/integrations" className="underline hover:text-clay-500 shrink-0">
              {tt('nav.integrations', 'Integrações')}
            </Link>
          </div>
        ) : null}

        {channel === 'email' ? (
          <input
            className="input !rounded-[14px] !py-2 !text-sm"
            placeholder={tt('inbox.subject', 'Assunto')}
            aria-label={tt('inbox.subject', 'Assunto')}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        ) : null}

        <div className="flex items-end gap-2 rounded-[26px] pl-4 pr-1.5 py-1.5 bg-white/55 dark:bg-white/[0.06] border border-white/75 dark:border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_10px_28px_-16px_rgba(14,42,51,0.4)] dark:shadow-[inset_0_1px_0_rgba(237,228,211,0.08)] transition-[border-color,box-shadow] duration-mh-fast ease-mh focus-within:border-clay-400/50 focus-within:shadow-[0_0_0_4px_var(--color-focus)]">
          {isMetaTemplate ? (
            <span className="self-center shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-mono bg-sage-500/10 text-sage-600 border border-sage-500/20">
              <FileText size={10} strokeWidth={1.5} />
              {template?.provider_template_name}
              <button type="button" onClick={() => { setTemplate(null); setText('') }} aria-label={tt('inbox.removeTemplate', 'Remover template')}>
                <X size={10} strokeWidth={1.5} />
              </button>
            </span>
          ) : null}
          <textarea
            ref={textRef}
            value={text}
            readOnly={isMetaTemplate}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void send()
              } else if (e.key === 'Enter' && !e.shiftKey && channel !== 'email') {
                e.preventDefault()
                void send()
              }
            }}
            placeholder={
              availableChannels.length
                ? channel === 'email'
                  ? tt('inbox.placeholderEmail', 'Escreva o e-mail')
                  : tt('inbox.placeholder', 'Escreva uma mensagem')
                : tt('inbox.noContact', 'hóspede sem contato')
            }
            disabled={!availableChannels.includes(channel)}
            aria-label={tt('inbox.message', 'Mensagem')}
            rows={channel === 'email' ? 4 : 1}
            style={{ resize: 'none', maxHeight: channel === 'email' ? 220 : 120 }}
            className="flex-1 min-w-0 py-2 text-sm text-ink-700 placeholder:text-ink-400 !bg-transparent !border-0 !shadow-none !outline-none focus:!shadow-none"
          />
          <button
            type="button"
            onClick={() => void send()}
            disabled={sending || (!text.trim() && !isMetaTemplate) || !availableChannels.includes(channel)}
            aria-label={tt('inbox.send', 'Enviar')}
            className="cc-btn-primary !p-0 w-10 h-10 shrink-0"
          >
            {sending ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> : <Send size={16} strokeWidth={1.5} />}
          </button>
        </div>
        <p className="hidden md:block mono-label !text-[10px] px-4">
          {channel === 'email' ? 'Ctrl+Enter envia' : 'Enter envia · Shift+Enter quebra linha'}
          {isMetaTemplate ? ' · template aprovado não pode ser editado' : ''}
        </p>
      </div>
    </>
  )
}
