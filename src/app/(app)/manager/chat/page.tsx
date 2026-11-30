'use client'

/**
 * DOMUS Chat — sistema de mensageria interna do hotel.
 *
 * Layout: lista de threads (esquerda) + conversa aberta (direita).
 * Mobile: drawer pra threads quando uma conversa está aberta.
 *
 * Realtime (Supabase Realtime channels):
 *   - Subscribe global: novas msgs em qualquer thread → atualiza lista
 *   - Subscribe por thread aberta: novas msgs aparecem no scroll na hora
 *
 * Latência zero (diretriz Mobius Hotel):
 *   - Optimistic UI: ao enviar msg, render local IMEDIATO; reconcilia
 *     com o servidor quando chega. Em caso de erro, rollback.
 *   - chat_mark_read em open + ao receber msg na thread aberta.
 *
 * RPCs do back: chat_list_threads, chat_thread_messages,
 *   chat_send_message, chat_create_thread, chat_mark_read.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Send, Plus, Search, ArrowLeft, MessageCircle, Users,
  Sparkles, ChefHat, Wrench, Bell, Crown,
  Briefcase,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import PushPermissionBubble from '@/components/chat/PushPermissionBubble'

// Setores: agrupam staff_roles + roles administrativas em "departamentos"
// pra criar grupos rápidos. Cada setor cria uma thread group única
// (idempotente — se já existir, abre a existente).
type Sector = {
  id: string
  label: string
  icon: React.ReactNode
  matches: (p: Profile) => boolean
}
const SECTORS: Sector[] = [
  { id: 'leadership',  label: 'Liderança',          icon: <Crown size={16} strokeWidth={1.5} />,
    matches: (p) => p.role === 'owner' || p.role === 'manager' },
  { id: 'governance',  label: 'Governança',         icon: <Sparkles size={16} strokeWidth={1.5} />,
    matches: (p) => ['housekeeper', 'housekeeping'].includes(p.staff_role ?? '') },
  { id: 'kitchen',     label: 'Cozinha & A&B',      icon: <ChefHat size={16} strokeWidth={1.5} />,
    matches: (p) => ['chef', 'food_beverage'].includes(p.staff_role ?? '') },
  { id: 'maintenance', label: 'Manutenção',         icon: <Wrench size={16} strokeWidth={1.5} />,
    matches: (p) => ['maintenance', 'pool_tech', 'gardener'].includes(p.staff_role ?? '') },
  { id: 'reception',   label: 'Recepção',           icon: <Bell size={16} strokeWidth={1.5} />,
    matches: (p) => ['front_desk', 'driver'].includes(p.staff_role ?? '') },
  { id: 'all_staff',   label: 'Toda a equipe',      icon: <Briefcase size={16} strokeWidth={1.5} />,
    matches: () => true },
]

type Thread = {
  id: string
  property_id: string
  type: 'direct' | 'group' | 'broadcast'
  title: string | null
  last_message_at: string
  last_message_preview: string | null
  archived: boolean
  unread_count: number
  participants: Array<{ profile_id: string; name: string; avatar: string | null; role: string; last_read_at: string }>
}

type Message = {
  id: string
  thread_id: string
  sender_profile_id: string
  sender_name: string
  sender_avatar: string | null
  body: string
  kind: 'text' | 'image' | 'file' | 'system'
  attachments: unknown
  created_at: string
  edited_at: string | null
  deleted_at: string | null
  reply_to_message_id: string | null
}

type Profile = {
  id: string
  name: string
  email: string
  role: string
  staff_role: string | null
  avatar: string | null
  active: boolean
}

const formatTime = (iso: string) => {
  const d = new Date(iso)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay) return d.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })
  const diffDays = Math.floor((now.getTime() - d.getTime()) / 86400000)
  if (diffDays < 7) return d.toLocaleDateString(getBcpLocaleNow(), { weekday: 'short' })
  return d.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })
}

const Avatar = ({ name, src, size = 36 }: { name: string; src: string | null; size?: number }) => {
  const initials = name.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase()
  if (src) return (
    <img src={src} alt={name} width={size} height={size}
      style={{ borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
      onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }} />
  )
  return (
    <span aria-hidden style={{
      width: size, height: size, borderRadius: '50%',
      background: 'var(--color-brand)', color: 'var(--color-surface)',
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      fontSize: size * 0.36, fontWeight: 500, flexShrink: 0,
      fontFamily: 'Inter, sans-serif',
    }}>{initials}</span>
  )
}

export default function ChatPage() {
  const { currentUser, loading: authLoading } = useAuth()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [threads, setThreads] = useState<Thread[]>([])
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [myProfileId, setMyProfileId] = useState<string | null>(null)
  const [composerText, setComposerText] = useState('')
  const [sending, setSending] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [newTab, setNewTab] = useState<'people' | 'sectors'>('people')
  const [creatingSector, setCreatingSector] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const scrollerRef = useRef<HTMLDivElement>(null)

  const activeThread = useMemo(
    () => threads.find(t => t.id === activeThreadId) ?? null,
    [threads, activeThreadId]
  )

  // ──────────────────────────────────────────────────────────────────
  // Carrega perfil do user atual + lista de threads + perfis da property
  // ──────────────────────────────────────────────────────────────────
  const loadInitial = useCallback(async () => {
    if (!propertyId || !currentUser) return

    // currentUser.id JÁ é o profile.id estável ('fernanda', 'maria' etc.)
    // — vem do AuthContext que mapeia auth.uid() → profile via auth_user_id.
    // Não precisamos de outra query.
    setMyProfileId(currentUser.id)

    const [threadsRes, allProfRes] = await Promise.all([
      supabase.rpc('chat_list_threads'),
      supabase.from('profiles')
        .select('id, name, email, role, staff_role, avatar, active')
        .eq('property_id', propertyId)
        .eq('active', true)
        .order('name'),
    ])

    if (threadsRes.data?.threads) setThreads(threadsRes.data.threads)
    if (allProfRes.data) setProfiles(allProfRes.data)
  }, [propertyId, currentUser])

  useEffect(() => { loadInitial() }, [loadInitial])

  // ──────────────────────────────────────────────────────────────────
  // Realtime global: nova msg em qualquer thread → atualiza lista
  // ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!myProfileId) return

    const channel = supabase
      .channel('chat-global-' + myProfileId)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages' },
        async () => {
          // Recarrega lista (RPC já calcula unread_count)
          const r = await supabase.rpc('chat_list_threads')
          if (r.data?.threads) setThreads(r.data.threads)
        }
      )
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [myProfileId])

  // ──────────────────────────────────────────────────────────────────
  // Quando troca de thread: carrega msgs + subscribe por-thread + mark read
  // ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!activeThreadId) { setMessages([]); return }

    let cancelled = false
    ;(async () => {
      const [msgsRes, _markRes] = await Promise.all([
        supabase.rpc('chat_thread_messages', { p_thread_id: activeThreadId, p_limit: 100 }),
        supabase.rpc('chat_mark_read', { p_thread_id: activeThreadId }),
      ])
      if (cancelled) return
      if (msgsRes.data?.messages) setMessages(msgsRes.data.messages)
      // refresh threads pra zerar unread count desta thread
      const r = await supabase.rpc('chat_list_threads')
      if (!cancelled && r.data?.threads) setThreads(r.data.threads)
    })()

    const channel = supabase
      .channel('chat-thread-' + activeThreadId)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `thread_id=eq.${activeThreadId}` },
        async (payload) => {
          // Como RLS pode não devolver tudo no payload bruto, busca a msg
          // formatada via RPC (com sender_name/avatar).
          const r = await supabase.rpc('chat_thread_messages', { p_thread_id: activeThreadId, p_limit: 100 })
          if (r.data?.messages) {
            setMessages(r.data.messages)
            // Auto mark-as-read se não fui eu
            if (payload.new?.sender_profile_id !== myProfileId) {
              await supabase.rpc('chat_mark_read', { p_thread_id: activeThreadId })
            }
          }
        }
      )
      .subscribe()

    return () => { cancelled = true; supabase.removeChannel(channel) }
  }, [activeThreadId, myProfileId])

  // Auto scroll pro fim quando msgs mudam
  useEffect(() => {
    if (!scrollerRef.current) return
    scrollerRef.current.scrollTop = scrollerRef.current.scrollHeight
  }, [messages, activeThreadId])

  // ──────────────────────────────────────────────────────────────────
  // Enviar mensagem (optimistic — latência zero)
  // ──────────────────────────────────────────────────────────────────
  const sendMessage = async () => {
    const body = composerText.trim()
    if (!body || !activeThreadId || !myProfileId) return

    setSending(true)
    setComposerText('')

    // Optimistic message
    const tempId = 'tmp_' + Date.now()
    const optimistic: Message = {
      id: tempId,
      thread_id: activeThreadId,
      sender_profile_id: myProfileId,
      sender_name: profiles.find(p => p.id === myProfileId)?.name ?? 'Eu',
      sender_avatar: profiles.find(p => p.id === myProfileId)?.avatar ?? null,
      body,
      kind: 'text',
      attachments: null,
      created_at: new Date().toISOString(),
      edited_at: null,
      deleted_at: null,
      reply_to_message_id: null,
    }
    setMessages(prev => [...prev, optimistic])

    const { data, error } = await supabase.rpc('chat_send_message', {
      p_thread_id: activeThreadId,
      p_body: body,
    })

    setSending(false)

    if (error || !data?.ok) {
      // Rollback
      setMessages(prev => prev.filter(m => m.id !== tempId))
      setComposerText(body)
      toast.error('Não foi possível enviar. Tente de novo.')
      return
    }

    // Fire-and-forget: dispara push pros recipients (auth_user_ids vêm do RPC)
    const recipients: Array<{ profile_id: string; auth_user_id: string }> = data.recipients ?? []
    const targetUserIds = recipients.map(r => r.auth_user_id).filter(Boolean)
    if (targetUserIds.length) {
      const senderName = profiles.find(p => p.id === myProfileId)?.name ?? 'Alguém'
      const threadDisplayName = activeThread ? threadDisplay(activeThread).name : 'Conversa'
      void fetch('/api/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to_auth_user_ids: targetUserIds,
          title: senderName + ' · ' + threadDisplayName,
          body,
          url: '/manager/chat?thread=' + activeThreadId,
          tag: 'chat-' + activeThreadId,
        }),
      }).catch(() => {})
    }
  }

  // ──────────────────────────────────────────────────────────────────
  // Criar nova conversa (DM com membro selecionado)
  // ──────────────────────────────────────────────────────────────────
  const startDirect = async (targetProfileId: string) => {
    if (!myProfileId || !propertyId) return

    // Já existe DM com essa pessoa?
    const existing = threads.find(t =>
      t.type === 'direct' &&
      t.participants.length === 2 &&
      t.participants.some(p => p.profile_id === targetProfileId)
    )
    if (existing) {
      setActiveThreadId(existing.id)
      setShowNew(false)
      return
    }

    const { data, error } = await supabase.rpc('chat_create_thread', {
      p_property_id: propertyId,
      p_type: 'direct',
      p_participant_profile_ids: [targetProfileId],
      p_title: null,
      p_initial_message: null,
    })
    if (error || !data?.ok) {
      toast.error('Não foi possível iniciar conversa.')
      return
    }
    // Recarrega lista + abre nova thread
    const r = await supabase.rpc('chat_list_threads')
    if (r.data?.threads) setThreads(r.data.threads)
    setActiveThreadId(data.thread_id)
    setShowNew(false)
  }

  // ──────────────────────────────────────────────────────────────────
  // Criar grupo por setor de trabalho
  // Idempotente: se já existe um grupo com mesmo título nesta property
  // e que inclui exatamente os mesmos participantes, abre em vez de criar.
  // ──────────────────────────────────────────────────────────────────
  const startSectorGroup = async (sector: Sector) => {
    if (!myProfileId || !propertyId) return
    setCreatingSector(sector.id)

    const members = profiles.filter(sector.matches)
    const memberIds = members.map(p => p.id)
    if (memberIds.length < 2) {
      toast.error('Setor sem membros suficientes pra grupo.')
      setCreatingSector(null)
      return
    }

    const title = sector.label
    const existing = threads.find(t =>
      t.type === 'group' && t.title === title &&
      t.participants.length === memberIds.length &&
      memberIds.every(id => t.participants.some(p => p.profile_id === id))
    )
    if (existing) {
      setActiveThreadId(existing.id)
      setShowNew(false)
      setCreatingSector(null)
      return
    }

    const { data, error } = await supabase.rpc('chat_create_thread', {
      p_property_id: propertyId,
      p_type: 'group',
      p_participant_profile_ids: memberIds.filter(id => id !== myProfileId),
      p_title: title,
      p_initial_message: null,
    })
    setCreatingSector(null)
    if (error || !data?.ok) {
      toast.error('Não foi possível criar grupo.')
      return
    }
    const r = await supabase.rpc('chat_list_threads')
    if (r.data?.threads) setThreads(r.data.threads)
    setActiveThreadId(data.thread_id)
    setShowNew(false)
  }

  // ──────────────────────────────────────────────────────────────────
  // Render helpers
  // ──────────────────────────────────────────────────────────────────
  const threadDisplay = (t: Thread) => {
    if (t.type === 'direct') {
      const other = t.participants.find(p => p.profile_id !== myProfileId)
      return {
        name: other?.name ?? 'Conversa',
        avatar: other?.avatar ?? null,
        kicker: 'Direta',
      }
    }
    return {
      name: t.title ?? 'Grupo sem título',
      avatar: null,
      kicker: t.type === 'broadcast' ? 'Aviso' : 'Grupo',
    }
  }

  const filteredThreads = useMemo(() => {
    const q = search.toLowerCase().trim()
    if (!q) return threads
    return threads.filter(t => {
      const d = threadDisplay(t)
      return d.name.toLowerCase().includes(q)
        || (t.last_message_preview ?? '').toLowerCase().includes(q)
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads, search, myProfileId])

  const otherProfiles = useMemo(
    () => profiles.filter(p => p.id !== myProfileId),
    [profiles, myProfileId]
  )

  return (
    <div className="min-h-screen bg-bone-50 dark:bg-ink-700">
      <Header />

      <div className="max-w-7xl mx-auto p-4 md:p-6">
        <div className="mb-4 md:mb-6">
          <h1 className="font-display text-3xl md:text-4xl text-ink-700 dark:text-bone-50" style={{ letterSpacing: '-0.025em' }}>
            Chat
          </h1>
          <p className="kicker text-ink-400 dark:text-bone-300 mt-1">
            Mensageria interna · tempo real
          </p>
        </div>

        <div className="bg-bone-100 dark:bg-ink-600 rounded-[14px] border border-bone-300 dark:border-ink-500 overflow-hidden"
             style={{ height: 'calc(100vh - 220px)', minHeight: 480 }}>
          <div className="grid h-full" style={{ gridTemplateColumns: 'minmax(280px, 340px) 1fr' }}>
            {/* ─────── Sidebar: lista de threads ─────── */}
            <aside className={cn(
              'border-r border-bone-300 dark:border-ink-500 flex flex-col bg-bone-50 dark:bg-ink-700',
              activeThreadId ? 'hidden md:flex' : 'flex'
            )}>
              <div className="p-3 border-b border-bone-300 dark:border-ink-500 flex items-center gap-2">
                <div className="flex-1 relative">
                  <Search size={14} strokeWidth={1.5}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 dark:text-bone-400" />
                  <input
                    type="text"
                    placeholder="Buscar conversas"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-bone-100 dark:bg-ink-600
                               border border-bone-300 dark:border-ink-500 rounded-full
                               text-ink-700 dark:text-bone-50 outline-none
                               focus:border-sage-500 dark:focus:border-sage-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowNew(true)}
                  aria-label="Nova conversa"
                  className="p-2 rounded-full bg-clay-400 text-bone-50 hover:bg-clay-500
                             transition-colors duration-domus-fast ease-domus"
                >
                  <Plus size={16} strokeWidth={1.5} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto">
                {filteredThreads.length === 0 ? (
                  <div className="p-8 text-center">
                    <MessageCircle size={32} strokeWidth={1.5}
                      className="mx-auto text-ink-300 dark:text-bone-400 mb-3" />
                    <p className="font-display text-base text-ink-700 dark:text-bone-50 mb-1">Nada por aqui.</p>
                    <p className="text-xs text-ink-400 dark:text-bone-300">
                      Toque em <Plus size={12} strokeWidth={1.5} className="inline -mt-px" /> pra começar.
                    </p>
                  </div>
                ) : filteredThreads.map(t => {
                  const d = threadDisplay(t)
                  const isActive = t.id === activeThreadId
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveThreadId(t.id)}
                      className={cn(
                        'w-full text-left px-3 py-3 flex items-start gap-3 border-b border-bone-200 dark:border-ink-600',
                        'transition-colors duration-domus-fast ease-domus',
                        isActive
                          ? 'bg-sage-100 dark:bg-sage-800'
                          : 'hover:bg-bone-100 dark:hover:bg-ink-600'
                      )}
                    >
                      <Avatar name={d.name} src={d.avatar} size={40} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-sm text-ink-700 dark:text-bone-50 truncate">
                            {d.name}
                          </span>
                          <span className="mono-label text-ink-400 dark:text-bone-400 flex-shrink-0">
                            {formatTime(t.last_message_at)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <span className="text-xs text-ink-400 dark:text-bone-300 truncate">
                            {t.last_message_preview ?? 'Sem mensagens'}
                          </span>
                          {t.unread_count > 0 && (
                            <span aria-label={`${t.unread_count} não lidas`}
                              className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5
                                         text-[10px] font-medium rounded-full bg-clay-400 text-bone-50">
                              {t.unread_count}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </aside>

            {/* ─────── Painel direito: thread aberta ─────── */}
            <section className={cn(
              'flex flex-col bg-bone-50 dark:bg-ink-700',
              activeThreadId ? 'flex' : 'hidden md:flex'
            )}>
              {!activeThread ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <MessageCircle size={48} strokeWidth={1.5}
                    className="text-ink-300 dark:text-bone-400 mb-4" />
                  <p className="font-display text-xl text-ink-700 dark:text-bone-50 mb-2">
                    Escolha uma conversa
                  </p>
                  <p className="text-sm text-ink-400 dark:text-bone-300 max-w-xs">
                    Selecione no painel esquerdo ou comece uma nova com a equipe.
                  </p>
                </div>
              ) : (
                <>
                  {/* Header da thread */}
                  <div className="px-4 py-3 border-b border-bone-300 dark:border-ink-500 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveThreadId(null)}
                      className="md:hidden p-1.5 rounded-full hover:bg-bone-200 dark:hover:bg-ink-600"
                      aria-label="Voltar"
                    >
                      <ArrowLeft size={16} strokeWidth={1.5} className="text-ink-700 dark:text-bone-50" />
                    </button>
                    {(() => {
                      const d = threadDisplay(activeThread)
                      return (
                        <>
                          <Avatar name={d.name} src={d.avatar} size={36} />
                          <div className="flex-1 min-w-0">
                            <div className="font-medium text-sm text-ink-700 dark:text-bone-50">{d.name}</div>
                            <div className="kicker text-ink-400 dark:text-bone-400">
                              {d.kicker} · {activeThread.participants.length} {activeThread.participants.length === 1 ? 'pessoa' : 'pessoas'}
                            </div>
                          </div>
                        </>
                      )
                    })()}
                  </div>

                  {/* Mensagens */}
                  <div ref={scrollerRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
                    {messages.length === 0 ? (
                      <div className="text-center text-sm text-ink-400 dark:text-bone-300 py-8">
                        Comece a conversa.
                      </div>
                    ) : messages.map((m) => {
                      const mine = m.sender_profile_id === myProfileId
                      return (
                        <div key={m.id} className={cn('flex gap-2', mine ? 'justify-end' : 'justify-start')}>
                          {!mine && <Avatar name={m.sender_name} src={m.sender_avatar} size={28} />}
                          <div className={cn(
                            'max-w-[75%] px-3 py-2 rounded-[14px]',
                            mine
                              ? 'bg-sage-500 text-bone-50'
                              : 'bg-bone-100 dark:bg-ink-600 text-ink-700 dark:text-bone-50 border border-bone-300 dark:border-ink-500'
                          )}>
                            {!mine && (
                              <div className="text-[11px] font-medium mb-0.5 text-sage-700 dark:text-sage-300">
                                {m.sender_name}
                              </div>
                            )}
                            <div className="text-sm whitespace-pre-wrap break-words">
                              {m.body}
                            </div>
                            <div className={cn(
                              'mono-label mt-1 text-right',
                              mine ? 'text-bone-200' : 'text-ink-400 dark:text-bone-400'
                            )}>
                              {formatTime(m.created_at)}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* Composer */}
                  <div className="px-3 py-3 border-t border-bone-300 dark:border-ink-500 flex items-end gap-2 bg-bone-100 dark:bg-ink-600">
                    <textarea
                      value={composerText}
                      onChange={e => setComposerText(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          sendMessage()
                        }
                      }}
                      placeholder="Escreva uma mensagem"
                      rows={1}
                      style={{ resize: 'none', maxHeight: 120 }}
                      className="flex-1 px-3 py-2 text-sm bg-bone-50 dark:bg-ink-700
                                 border border-bone-300 dark:border-ink-500 rounded-[14px]
                                 text-ink-700 dark:text-bone-50 outline-none
                                 focus:border-sage-500 dark:focus:border-sage-400"
                    />
                    <button
                      type="button"
                      onClick={sendMessage}
                      disabled={!composerText.trim() || sending}
                      aria-label="Enviar"
                      className="p-3 rounded-full bg-clay-400 text-bone-50
                                 hover:bg-clay-500 disabled:opacity-40 disabled:cursor-not-allowed
                                 transition-colors duration-domus-fast ease-domus"
                    >
                      <Send size={16} strokeWidth={1.5} />
                    </button>
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      </div>

      {/* Bubble pra ativar notificações (latência zero, esconde se denied/subscribed) */}
      <PushPermissionBubble />

      {/* Modal: Nova conversa (abas Pessoas + Setores) */}
      {showNew && (
        <div
          role="dialog"
          aria-label="Nova conversa"
          className="fixed inset-0 z-50 flex items-center justify-center px-4"
          onClick={() => setShowNew(false)}
        >
          <div className="absolute inset-0 bg-ink-700/60 backdrop-blur-md" />
          <div
            onClick={e => e.stopPropagation()}
            className="relative w-full max-w-md bg-bone-50 dark:bg-ink-600 rounded-[14px]
                       border border-bone-300 dark:border-ink-500 p-5 shadow-xl"
          >
            <div className="flex items-center gap-2 mb-4">
              <Users size={18} strokeWidth={1.5} className="text-sage-700 dark:text-sage-300" />
              <h2 className="font-display text-xl text-ink-700 dark:text-bone-50">Nova conversa</h2>
            </div>

            {/* Tabs */}
            <div className="flex gap-1 mb-3 p-1 rounded-full bg-bone-200 dark:bg-ink-700">
              <button
                type="button"
                onClick={() => setNewTab('people')}
                className={cn(
                  'flex-1 px-3 py-1.5 text-xs font-medium rounded-full',
                  'transition-colors duration-domus-fast ease-domus',
                  newTab === 'people'
                    ? 'bg-bone-50 dark:bg-ink-500 text-ink-700 dark:text-bone-50 shadow-sm'
                    : 'text-ink-400 dark:text-bone-300 hover:text-ink-700 dark:hover:text-bone-50'
                )}
              >
                Pessoas
              </button>
              <button
                type="button"
                onClick={() => setNewTab('sectors')}
                className={cn(
                  'flex-1 px-3 py-1.5 text-xs font-medium rounded-full',
                  'transition-colors duration-domus-fast ease-domus',
                  newTab === 'sectors'
                    ? 'bg-bone-50 dark:bg-ink-500 text-ink-700 dark:text-bone-50 shadow-sm'
                    : 'text-ink-400 dark:text-bone-300 hover:text-ink-700 dark:hover:text-bone-50'
                )}
              >
                Grupos por setor
              </button>
            </div>

            <div className="max-h-[50vh] overflow-y-auto -mx-2">
              {newTab === 'people' ? (
                otherProfiles.length === 0 ? (
                  <div className="px-2 py-4 text-sm text-ink-400 dark:text-bone-300">
                    Nenhum outro membro nesta propriedade.
                  </div>
                ) : otherProfiles.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => startDirect(p.id)}
                    className="w-full text-left px-2 py-3 flex items-center gap-3
                               hover:bg-bone-100 dark:hover:bg-ink-700 rounded-[10px]
                               transition-colors duration-domus-fast ease-domus"
                  >
                    <Avatar name={p.name} src={p.avatar} size={36} />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-ink-700 dark:text-bone-50">{p.name}</div>
                      <div className="kicker text-ink-400 dark:text-bone-400">
                        {p.role}{p.staff_role ? ` · ${p.staff_role}` : ''}
                      </div>
                    </div>
                  </button>
                ))
              ) : (
                SECTORS.map(s => {
                  const members = profiles.filter(s.matches)
                  const count = members.length
                  const enabled = count >= 2
                  const busy = creatingSector === s.id
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => enabled && !busy && startSectorGroup(s)}
                      disabled={!enabled || busy}
                      className={cn(
                        'w-full text-left px-2 py-3 flex items-center gap-3 rounded-[10px]',
                        'transition-colors duration-domus-fast ease-domus',
                        enabled && !busy
                          ? 'hover:bg-bone-100 dark:hover:bg-ink-700 cursor-pointer'
                          : 'opacity-50 cursor-not-allowed'
                      )}
                    >
                      <span aria-hidden className="w-9 h-9 rounded-full bg-sage-100 dark:bg-sage-800
                                                    text-sage-700 dark:text-sage-200
                                                    flex items-center justify-center flex-shrink-0">
                        {s.icon}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-ink-700 dark:text-bone-50">{s.label}</div>
                        <div className="kicker text-ink-400 dark:text-bone-400">
                          {count === 0 ? 'sem membros' :
                           count === 1 ? '1 pessoa · grupo precisa de 2+' :
                           `${count} pessoas`}
                          {busy ? ' · criando…' : ''}
                        </div>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="px-4 py-2 text-sm rounded-full
                           text-ink-700 dark:text-bone-50
                           hover:bg-bone-200 dark:hover:bg-ink-700
                           transition-colors duration-domus-fast ease-domus"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
