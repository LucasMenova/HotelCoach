'use client'

/**
 * /manager/inbox — Inbox unificada do hóspede (WhatsApp, e-mail, SMS).
 *
 * Lista de conversas (filtros canal / não lidas / minhas / status / por
 * reserva, busca), conversa com bolhas de vidro e composer com canal,
 * modelos e "Sugerir resposta" (Claude). Tudo persiste via RPCs inbox_*
 * (migration 107); envio passa por /api/inbox/send → sendGuestMessage.
 * Sem credenciais, os envios são simulados e rotulados "modo demonstração".
 *
 * Deep links: ?c=<conversa> (notificação) · ?reservation=<id> (filtro).
 * Atalhos: "/" busca · "n" nova conversa · Esc fecha a conversa.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { BedDouble, Inbox as InboxIcon, Info, Plus, Search, X } from 'lucide-react'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import type {
  InboxAssignee,
  InboxChannel,
  InboxConversation,
  InboxListResponse,
  InboxMessage,
  InboxTemplate,
  InboxThreadResponse,
  MessagingStatus,
} from '@/lib/integrations/messaging/types'
import { CHANNEL_LABEL, ChannelIcon, GuestAvatar, fmtListTime, stayLabel } from '@/components/inbox/inbox-ui'
import { ThreadPane, type DraftTarget } from './_components/ThreadPane'
import { NewConversationModal } from './_components/NewConversationModal'

type Filters = {
  channel: InboxChannel | null
  unread: boolean
  assigned: 'me' | 'unassigned' | null
  status: 'open' | 'closed' | 'all'
  reservationId: string | null
  search: string
}

const INITIAL_FILTERS: Filters = { channel: null, unread: false, assigned: null, status: 'open', reservationId: null, search: '' }

export default function InboxPage() {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const hotelName = currentProperty?.name ?? 'Hotel'
  const { tt } = useTheme()

  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<InboxListResponse | null>(null)
  const [filters, setFilters] = useState<Filters>(INITIAL_FILTERS)
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  const [searchInput, setSearchInput] = useState('')

  const [templates, setTemplates] = useState<InboxTemplate[]>([])
  const [assignees, setAssignees] = useState<InboxAssignee[]>([])
  const [status, setStatus] = useState<MessagingStatus | null>(null)

  const [activeId, setActiveId] = useState<string | null>(null)
  const activeIdRef = useRef<string | null>(null)
  activeIdRef.current = activeId
  const [thread, setThread] = useState<{ conversation: InboxConversation; messages: InboxMessage[] } | null>(null)
  const [threadLoading, setThreadLoading] = useState(false)
  const [draft, setDraft] = useState<DraftTarget | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const fetchList = useCallback(async () => {
    if (!propertyId) return
    const f = filtersRef.current
    const { data, error } = await supabase.rpc('inbox_list', {
      p_property_id: propertyId,
      p_channel: f.channel,
      p_unread_only: f.unread,
      p_reservation_id: f.reservationId,
      p_status: f.status,
      p_search: f.search.trim() || null,
      p_assigned: f.assigned,
    })
    if (!error && data) setList(data as InboxListResponse)
  }, [propertyId])

  const fetchThread = useCallback(
    async (id: string, opts: { silent?: boolean } = {}) => {
      if (!propertyId) return
      if (!opts.silent) setThreadLoading(true)
      try {
        const { data, error } = await supabase.rpc('inbox_thread', { p_property_id: propertyId, p_conversation_id: id })
        const r = data as InboxThreadResponse | null
        if (activeIdRef.current !== id) return
        if (!error && r?.ok) {
          setThread({ conversation: r.conversation, messages: r.messages })
          if (r.conversation.unread_count > 0) {
            await supabase.rpc('inbox_mark_read', { p_property_id: propertyId, p_conversation_id: id })
            setList((prev) =>
              prev
                ? {
                    ...prev,
                    counts: {
                      ...prev.counts,
                      unread_conversations: Math.max(0, prev.counts.unread_conversations - 1),
                      unread_messages: Math.max(0, prev.counts.unread_messages - r.conversation.unread_count),
                    },
                    items: prev.items.map((c) => (c.id === id ? { ...c, unread_count: 0 } : c)),
                  }
                : prev,
            )
          }
        } else if (!opts.silent) {
          setThread(null)
        }
      } finally {
        if (!opts.silent) setThreadLoading(false)
      }
    },
    [propertyId],
  )

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      // Deep links (sem useSearchParams para não exigir Suspense).
      const params = new URLSearchParams(window.location.search)
      const res = params.get('reservation')
      if (res && filtersRef.current.reservationId !== res) {
        filtersRef.current = { ...filtersRef.current, reservationId: res, status: 'all' }
        setFilters(filtersRef.current)
      }
      const [, tpl, asg, st] = await Promise.all([
        fetchList(),
        supabase.rpc('inbox_templates', { p_property_id: propertyId }),
        supabase.rpc('inbox_assignees', { p_property_id: propertyId }),
        fetch(`/api/inbox/status?property_id=${encodeURIComponent(propertyId)}`)
          .then((r) => (r.ok ? (r.json() as Promise<MessagingStatus>) : null))
          .catch(() => null),
      ])
      if (!tpl.error && Array.isArray(tpl.data)) setTemplates(tpl.data as InboxTemplate[])
      if (!asg.error && Array.isArray(asg.data)) setAssignees(asg.data as InboxAssignee[])
      setStatus(st)
      const c = params.get('c')
      if (c) {
        setActiveId(c)
        activeIdRef.current = c
        void fetchThread(c)
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, fetchList, fetchThread])

  usePageBootstrap(load, setLoading)

  // Filtros → recarrega só a lista.
  const filtersKey = JSON.stringify(filters)
  const firstFilters = useRef(true)
  useEffect(() => {
    if (firstFilters.current) {
      firstFilters.current = false
      return
    }
    void fetchList()
  }, [filtersKey, fetchList])

  // Busca com debounce.
  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput !== filtersRef.current.search) setFilters((f) => ({ ...f, search: searchInput }))
    }, 280)
    return () => clearTimeout(t)
  }, [searchInput])

  // Tempo real: novas mensagens / mudanças de status.
  useEffect(() => {
    if (!propertyId) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const refresh = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        void fetchList()
        if (activeIdRef.current) void fetchThread(activeIdRef.current, { silent: true })
      }, 350)
    }
    const channel = supabase
      .channel(`inbox-${propertyId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inbox_messages', filter: `property_id=eq.${propertyId}` }, refresh)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'inbox_conversations', filter: `property_id=eq.${propertyId}` }, refresh)
      .subscribe()
    return () => {
      if (timer) clearTimeout(timer)
      supabase.removeChannel(channel)
    }
  }, [propertyId, fetchList, fetchThread])

  const openConversation = useCallback(
    (id: string) => {
      setDraft(null)
      setActiveId(id)
      activeIdRef.current = id
      setThread((t) => (t?.conversation.id === id ? t : null))
      window.history.replaceState(null, '', `?c=${encodeURIComponent(id)}`)
      void fetchThread(id)
    },
    [fetchThread],
  )

  const closeConversation = useCallback(() => {
    setActiveId(null)
    activeIdRef.current = null
    setThread(null)
    setDraft(null)
    window.history.replaceState(null, '', window.location.pathname)
  }, [])

  // Atalhos de teclado.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
      if (e.key === 'Escape' && !newOpen && (activeIdRef.current || draft)) {
        if (typing) (el as HTMLElement).blur()
        else closeConversation()
        return
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '/') {
        e.preventDefault()
        searchRef.current?.focus()
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault()
        setNewOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [closeConversation, draft, newOpen])

  const pickReservation = async (target: DraftTarget) => {
    setNewOpen(false)
    if (!propertyId) return
    const { data } = await supabase.rpc('inbox_list', {
      p_property_id: propertyId,
      p_reservation_id: target.reservation_id,
      p_status: 'all',
    })
    const existing = (data as InboxListResponse | null)?.items?.[0]
    if (existing) {
      openConversation(existing.id)
      return
    }
    setActiveId(null)
    activeIdRef.current = null
    setThread(null)
    setDraft(target)
  }

  const onSent = async (conversationId: string | null) => {
    await fetchList()
    if (conversationId) {
      if (conversationId !== activeIdRef.current) openConversation(conversationId)
      else void fetchThread(conversationId, { silent: true })
    }
  }

  const onChanged = async () => {
    await fetchList()
    if (activeIdRef.current) void fetchThread(activeIdRef.current, { silent: true })
  }

  const counts = list?.counts
  const items = useMemo(() => list?.items ?? [], [list])
  const reservationFilterCode = useMemo(() => {
    if (!filters.reservationId) return null
    return items.find((c) => c.reservation_id === filters.reservationId)?.reservation_code ?? filters.reservationId
  }, [filters.reservationId, items])
  const allDemo = status ? (['whatsapp', 'email', 'sms'] as InboxChannel[]).every((c) => !status.channels[c].live) : false
  const showThread = !!activeId || !!draft

  return (
    <div className="min-h-screen">
      <Header title={tt('nav.inbox', 'Inbox')} />

      <div className="max-w-7xl mx-auto px-3 sm:px-4 md:px-6 py-4 md:py-6">
        <Reveal className="mb-4 md:mb-6 px-1">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
            <div>
              <p className="kicker">{tt('inbox.kicker', 'Hóspedes · WhatsApp, e-mail e SMS')}</p>
              <h1 className="font-display text-[32px] md:text-[40px] leading-[1.02] tracking-[-0.025em] text-ink-700 mt-1.5">
                {tt('nav.inbox', 'Inbox')}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {[
                { label: tt('inbox.unread', 'Não lidas'), value: counts?.unread_conversations ?? 0 },
                { label: tt('inbox.awaiting', 'Aguardando resposta'), value: counts?.awaiting_reply ?? 0 },
                { label: tt('inbox.open', 'Abertas'), value: counts?.open ?? 0 },
              ].map((s) => (
                <div key={s.label} className="glass-subtle px-4 py-2.5">
                  <p className="mono-label !text-[10px]">{s.label}</p>
                  <p className="font-display text-2xl text-ink-700 leading-none mt-1 tabular-nums">{loading ? '–' : s.value}</p>
                </div>
              ))}
              <button type="button" onClick={() => setNewOpen(true)} className="cc-btn-secondary" aria-haspopup="dialog">
                <Plus size={15} strokeWidth={1.5} />
                {tt('inbox.newConversation', 'Nova conversa')}
              </button>
            </div>
          </div>
          {allDemo ? (
            <div className="mt-4 flex items-center gap-2 rounded-[14px] px-3.5 py-2.5 text-xs text-ink-500 glass-subtle">
              <Info size={14} strokeWidth={1.5} className="shrink-0 text-sage-500" />
              <span className="flex-1">
                {tt('inbox.demoBanner', 'Modo demonstração — conecte WhatsApp, e-mail ou SMS em Integrações. Envios ficam registrados e marcados como simulados.')}
              </span>
              <Link href="/manager/integrations" className="underline hover:text-clay-500 shrink-0">
                {tt('nav.integrations', 'Integrações')}
              </Link>
            </div>
          ) : null}
        </Reveal>

        <div className="glass rounded-[28px] overflow-hidden" style={{ height: 'calc(100vh - 230px)', minHeight: 520 }}>
          <div className="grid h-full grid-rows-[minmax(0,1fr)] grid-cols-1 md:grid-cols-[minmax(300px,370px)_1fr]">
            {/* Lista */}
            <aside
              className={cn(
                'md:border-r border-[color:var(--glass-border-soft)] flex-col min-h-0',
                showThread ? 'hidden md:flex' : 'flex',
              )}
              aria-label={tt('inbox.conversations', 'Conversas')}
            >
              <div className="p-3 space-y-2.5 border-b border-[color:var(--glass-border-soft)]">
                <div className="relative">
                  <Search size={14} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10" />
                  <input
                    ref={searchRef}
                    type="search"
                    placeholder={tt('inbox.search', 'Buscar hóspede, reserva ou texto')}
                    aria-label={tt('inbox.search', 'Buscar hóspede, reserva ou texto')}
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    className="input !rounded-full !pl-10 !py-2.5"
                  />
                </div>
                <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label={tt('inbox.channel', 'Canal')}>
                  {([null, 'whatsapp', 'email', 'sms'] as (InboxChannel | null)[]).map((c) => {
                    const active = filters.channel === c
                    const n = c ? counts?.[c] ?? 0 : counts?.open ?? 0
                    return (
                      <button
                        key={c ?? 'all'}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setFilters((f) => ({ ...f, channel: c }))}
                        className={cn(
                          'shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs transition-colors duration-mh-fast ease-mh',
                          active ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                        )}
                      >
                        {c ? <ChannelIcon channel={c} size={12} /> : <InboxIcon size={12} strokeWidth={1.5} />}
                        {c ? CHANNEL_LABEL[c] : tt('inbox.all', 'Todas')}
                        <span className="font-mono text-[10px] tabular-nums opacity-70">{n}</span>
                      </button>
                    )
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={filters.unread}
                    onClick={() => setFilters((f) => ({ ...f, unread: !f.unread }))}
                    className={cn('rounded-full px-2.5 py-1 text-[11px] border transition-colors', filters.unread ? 'border-sage-500/40 bg-sage-500/10 text-sage-600' : 'border-[color:var(--glass-border-soft)] text-ink-400 hover:text-ink-700')}
                  >
                    {tt('inbox.unread', 'Não lidas')} · {counts?.unread_conversations ?? 0}
                  </button>
                  <button
                    type="button"
                    aria-pressed={filters.assigned === 'me'}
                    onClick={() => setFilters((f) => ({ ...f, assigned: f.assigned === 'me' ? null : 'me' }))}
                    className={cn('rounded-full px-2.5 py-1 text-[11px] border transition-colors', filters.assigned === 'me' ? 'border-sage-500/40 bg-sage-500/10 text-sage-600' : 'border-[color:var(--glass-border-soft)] text-ink-400 hover:text-ink-700')}
                  >
                    {tt('inbox.mine', 'Minhas')} · {counts?.mine ?? 0}
                  </button>
                  <button
                    type="button"
                    aria-pressed={filters.assigned === 'unassigned'}
                    onClick={() => setFilters((f) => ({ ...f, assigned: f.assigned === 'unassigned' ? null : 'unassigned' }))}
                    className={cn('rounded-full px-2.5 py-1 text-[11px] border transition-colors', filters.assigned === 'unassigned' ? 'border-sage-500/40 bg-sage-500/10 text-sage-600' : 'border-[color:var(--glass-border-soft)] text-ink-400 hover:text-ink-700')}
                  >
                    {tt('inbox.unassignedFilter', 'Sem responsável')} · {counts?.unassigned ?? 0}
                  </button>
                  <label className="sr-only" htmlFor="ibx-status">
                    {tt('inbox.status', 'Status')}
                  </label>
                  <select
                    id="ibx-status"
                    className="input !py-1 !pl-2.5 !pr-7 !text-[11px] !rounded-full !w-auto ml-auto"
                    value={filters.status}
                    onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value as Filters['status'] }))}
                  >
                    <option value="open">{tt('inbox.open', 'Abertas')}</option>
                    <option value="closed">{tt('inbox.closedFilter', 'Encerradas')} · {counts?.closed ?? 0}</option>
                    <option value="all">{tt('inbox.all', 'Todas')}</option>
                  </select>
                </div>
                {filters.reservationId ? (
                  <div className="flex items-center gap-2 rounded-full pl-3 pr-1 py-1 text-xs bg-sage-500/10 text-sage-700 border border-sage-500/20">
                    <BedDouble size={12} strokeWidth={1.5} />
                    <span className="flex-1 truncate">
                      {tt('inbox.reservationFilter', 'Reserva')} {reservationFilterCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setFilters((f) => ({ ...f, reservationId: null, status: 'open' }))
                        window.history.replaceState(null, '', window.location.pathname)
                      }}
                      className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-white/50"
                      aria-label={tt('inbox.clearFilter', 'Limpar filtro')}
                    >
                      <X size={12} strokeWidth={1.5} />
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="flex-1 overflow-y-auto p-1.5">
                {loading ? (
                  <div className="space-y-1.5 p-1">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="h-[68px] rounded-[18px] skeleton-shimmer" />
                    ))}
                  </div>
                ) : items.length === 0 ? (
                  <div className="px-6 py-12 text-center">
                    <span className="mx-auto w-12 h-12 rounded-full flex items-center justify-center text-ink-400 bg-white/50 dark:bg-white/[0.06] border border-white/70 dark:border-white/10">
                      <InboxIcon size={20} strokeWidth={1.5} />
                    </span>
                    <p className="font-display text-[20px] text-ink-700 mt-4">
                      {filters.unread ? tt('inbox.emptyUnread', 'Nada requer você.') : tt('inbox.empty', 'Nenhuma conversa.')}
                    </p>
                    <p className="mono-label mt-2">
                      {filters.search || filters.channel || filters.reservationId || filters.assigned
                        ? tt('inbox.emptyFiltered', 'ajuste os filtros')
                        : tt('inbox.emptyHint', 'n · nova conversa')}
                    </p>
                  </div>
                ) : (
                  items.map((c) => {
                    const isActive = c.id === activeId
                    const name = c.contact_name ?? c.guest_name ?? c.contact_phone ?? c.contact_email ?? 'Hóspede'
                    const stay = c.reservation_code ? `${c.reservation_code} · ${stayLabel(c)}` : null
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => openConversation(c.id)}
                        aria-current={isActive ? 'true' : undefined}
                        className={cn(
                          'relative w-full text-left px-3 py-3 flex items-start gap-3 rounded-[18px] transition-colors duration-mh-fast ease-mh',
                          isActive ? 'mh-nav-pill' : 'hover:bg-white/35 dark:hover:bg-white/[0.04]',
                        )}
                      >
                        <GuestAvatar name={name} channel={c.channel} size={40} />
                        <span className="relative flex-1 min-w-0">
                          <span className="flex items-center justify-between gap-2">
                            <span className={cn('text-sm text-ink-700 truncate', c.unread_count > 0 ? 'font-semibold' : 'font-medium')}>{name}</span>
                            <span className="mono-label !text-[10px] shrink-0">{fmtListTime(c.last_message_at)}</span>
                          </span>
                          {c.subject && c.channel === 'email' ? (
                            <span className="block text-xs text-ink-600 truncate mt-0.5">{c.subject}</span>
                          ) : null}
                          <span className="flex items-center justify-between gap-2 mt-0.5">
                            <span className={cn('text-xs truncate', c.unread_count > 0 ? 'text-ink-600' : 'text-ink-400')}>
                              {c.last_direction === 'outbound' ? tt('inbox.you', 'Você: ') : ''}
                              {c.last_message_preview ?? tt('inbox.noMessages', 'Sem mensagens')}
                            </span>
                            {c.unread_count > 0 ? (
                              <span
                                aria-label={`${c.unread_count} não lidas`}
                                className="cc-badge-attention !px-1.5 !py-0 min-w-[20px] h-[20px] justify-center !text-[10px] font-mono tabular-nums animate-scale-in"
                              >
                                {c.unread_count}
                              </span>
                            ) : c.last_status === 'failed' ? (
                              <span className="cc-badge-alert !px-1.5 !py-0 h-[18px] !text-[9.5px]">{tt('inbox.failed', 'falhou')}</span>
                            ) : null}
                          </span>
                          {stay || c.assigned_name ? (
                            <span className="mt-1.5 flex items-center gap-1.5 mono-label !text-[9.5px] text-ink-400">
                              {stay ? (
                                <span className="inline-flex items-center gap-1 truncate">
                                  <BedDouble size={10} strokeWidth={1.5} />
                                  {stay}
                                </span>
                              ) : null}
                              {c.assigned_name ? <span className="ml-auto shrink-0">· {c.assigned_name.split(' ')[0]}</span> : null}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    )
                  })
                )}
              </div>
            </aside>

            {/* Conversa */}
            <section className={cn('flex-col min-h-0 min-w-0', showThread ? 'flex' : 'hidden md:flex')}>
              {propertyId ? (
                <ThreadPane
                  propertyId={propertyId}
                  hotelName={hotelName}
                  conversation={thread?.conversation ?? null}
                  draft={draft}
                  messages={thread?.messages ?? []}
                  loading={threadLoading}
                  templates={templates}
                  assignees={assignees}
                  status={status}
                  onBack={closeConversation}
                  onSent={onSent}
                  onChanged={onChanged}
                />
              ) : null}
            </section>
          </div>
        </div>
      </div>

      {propertyId ? (
        <NewConversationModal open={newOpen} propertyId={propertyId} onClose={() => setNewOpen(false)} onPick={pickReservation} />
      ) : null}
    </div>
  )
}
