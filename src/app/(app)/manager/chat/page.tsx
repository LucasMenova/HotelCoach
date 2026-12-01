'use client'

/**
 * Mobius Hotel · Chat — sistema de mensageria interna do hotel.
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
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  Send, Plus, Search, ArrowLeft, MessageCircle, Users,
  Sparkles, ChefHat, Wrench, Bell, Crown,
  Briefcase, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useFx } from '@/components/fx/FxProvider'
import { Reveal } from '@/components/fx/Motion'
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
      className="rounded-full object-cover shrink-0 ring-2 ring-white/60 dark:ring-white/10"
      style={{ width: size, height: size }}
      onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }} />
  )
  return (
    <span
      aria-hidden
      className="inline-flex items-center justify-center rounded-full shrink-0 font-medium text-marfim-50 bg-gradient-to-br from-sage-400 to-ink-700 ring-2 ring-white/60 dark:ring-white/10"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
    >
      {initials}
    </span>
  )
}

const EASE = [0.2, 0.8, 0.2, 1] as const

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

  const { mode } = useFx()
  const reduce = useReducedMotion()
  const rich = mode === 'full' && !reduce

  // Esc fecha o modal "Nova conversa"
  useEffect(() => {
    if (!showNew) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowNew(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showNew])

  return (
    <div className="min-h-screen">
      <Header />

      <div className="max-w-7xl mx-auto px-3 sm:px-4 md:px-6 py-4 md:py-6">
        <Reveal className="mb-4 md:mb-6 px-1">
          <p className="kicker">Mensageria interna · tempo real</p>
          <h1 className="font-display text-[32px] md:text-[40px] leading-[1.02] tracking-[-0.025em] text-ink-700 mt-1.5">
            Chat
          </h1>
        </Reveal>

        <div
          className="glass rounded-[28px] overflow-hidden"
          style={{ height: 'calc(100vh - 220px)', minHeight: 480 }}
        >
          <div className="grid h-full grid-rows-[minmax(0,1fr)] grid-cols-1 md:grid-cols-[minmax(280px,340px)_1fr]">
            {/* ─────── Sidebar: lista de threads ─────── */}
            <aside className={cn(
              'md:border-r border-[color:var(--glass-border-soft)] flex-col min-h-0',
              activeThreadId ? 'hidden md:flex' : 'flex'
            )}>
              <div className="p-3 border-b border-[color:var(--glass-border-soft)] flex items-center gap-2">
                <div className="flex-1 relative">
                  <Search size={14} strokeWidth={1.5}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10" />
                  <input
                    type="text"
                    placeholder="Buscar conversas"
                    aria-label="Buscar conversas"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    className="input !rounded-full !pl-10 !py-2.5"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowNew(true)}
                  aria-label="Nova conversa"
                  aria-haspopup="dialog"
                  aria-expanded={showNew}
                  className="cc-btn-primary !p-0 w-10 h-10 shrink-0"
                >
                  <Plus size={18} strokeWidth={1.5} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-1.5">
                {filteredThreads.length === 0 ? (
                  <div className="px-6 py-12 text-center">
                    <span className="mx-auto w-12 h-12 rounded-full flex items-center justify-center text-ink-400 bg-white/50 dark:bg-white/[0.06] border border-white/70 dark:border-white/10">
                      <MessageCircle size={20} strokeWidth={1.5} />
                    </span>
                    <p className="font-display text-[20px] text-ink-700 mt-4">
                      {search ? 'Nada encontrado.' : 'Nada por aqui.'}
                    </p>
                    <p className="text-xs text-ink-400 mt-1.5">
                      {search
                        ? 'Tente outro nome.'
                        : <>Toque em <Plus size={12} strokeWidth={1.5} className="inline -mt-px" /> pra começar.</>}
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
                      aria-current={isActive ? 'true' : undefined}
                      className={cn(
                        'relative w-full text-left px-3 py-3 flex items-start gap-3 rounded-[18px]',
                        'transition-colors duration-mh-fast ease-mh',
                        !isActive && 'hover:bg-white/35 dark:hover:bg-white/[0.04]'
                      )}
                    >
                      {isActive && (
                        rich ? (
                          <motion.span
                            layoutId="chat-thread-pill"
                            aria-hidden
                            className="absolute inset-0 rounded-[18px] mh-nav-pill"
                            transition={{ type: 'spring', stiffness: 420, damping: 38 }}
                          />
                        ) : (
                          <span aria-hidden className="absolute inset-0 rounded-[18px] mh-nav-pill" />
                        )
                      )}
                      <span className="relative"><Avatar name={d.name} src={d.avatar} size={40} /></span>
                      <div className="relative flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className={cn('text-sm text-ink-700 truncate', t.unread_count > 0 ? 'font-semibold' : 'font-medium')}>
                            {d.name}
                          </span>
                          <span className="mono-label !text-[10px] flex-shrink-0">
                            {formatTime(t.last_message_at)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <span className={cn('text-xs truncate', t.unread_count > 0 ? 'text-ink-600' : 'text-ink-400')}>
                            {t.last_message_preview ?? 'Sem mensagens'}
                          </span>
                          {t.unread_count > 0 && (
                            <span aria-label={`${t.unread_count} não lidas`}
                              className="cc-badge-attention !px-1.5 !py-0 min-w-[20px] h-[20px] justify-center !text-[10px] font-mono tabular-nums animate-scale-in">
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
              'flex-col min-h-0 min-w-0',
              activeThreadId ? 'flex' : 'hidden md:flex'
            )}>
              {!activeThread ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <span className="w-16 h-16 rounded-full flex items-center justify-center text-sage-600 bg-sage-500/10 border border-sage-500/20">
                    <MessageCircle size={26} strokeWidth={1.5} />
                  </span>
                  <p className="font-display text-[26px] text-ink-700 mt-5">
                    Escolha uma conversa
                  </p>
                  <p className="text-sm text-ink-400 max-w-xs mt-2">
                    Selecione ao lado ou comece uma nova com a equipe.
                  </p>
                </div>
              ) : (
                <>
                  {/* Header da thread */}
                  <div className="px-3 sm:px-4 py-3 border-b border-[color:var(--glass-border-soft)] flex items-center gap-3 bg-white/20 dark:bg-white/[0.02]">
                    <button
                      type="button"
                      onClick={() => setActiveThreadId(null)}
                      className="md:hidden w-9 h-9 rounded-full flex items-center justify-center text-ink-600 hover:bg-white/40 dark:hover:bg-white/[0.06] transition-colors"
                      aria-label="Voltar"
                    >
                      <ArrowLeft size={18} strokeWidth={1.5} />
                    </button>
                    {(() => {
                      const d = threadDisplay(activeThread)
                      return (
                        <>
                          <Avatar name={d.name} src={d.avatar} size={38} />
                          <div className="flex-1 min-w-0">
                            <div className="font-display text-[18px] leading-tight text-ink-700 truncate">{d.name}</div>
                            <div className="mono-label !text-[10px] mt-0.5">
                              {d.kicker} · {activeThread.participants.length} {activeThread.participants.length === 1 ? 'pessoa' : 'pessoas'}
                            </div>
                          </div>
                        </>
                      )
                    })()}
                  </div>

                  {/* Mensagens */}
                  <div ref={scrollerRef} className="flex-1 overflow-y-auto px-3 sm:px-5 py-5 space-y-2.5">
                    {messages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center py-8">
                        <p className="font-display text-[20px] text-ink-700">Comece a conversa.</p>
                        <p className="mono-label mt-2">mensagens chegam em tempo real</p>
                      </div>
                    ) : messages.map((m) => {
                      const mine = m.sender_profile_id === myProfileId
                      const pending = m.id.startsWith('tmp_')
                      // Entrada só pra msg recebida ou otimista — a confirmação
                      // do servidor troca o id da minha msg e não deve piscar.
                      const animateIn = rich && (pending || !mine)
                      return (
                        <motion.div
                          key={m.id}
                          initial={animateIn ? { opacity: 0, y: 8, scale: 0.98 } : false}
                          animate={{ opacity: 1, y: 0, scale: 1, transitionEnd: { transform: 'none' } }}
                          transition={{ duration: animateIn ? 0.22 : 0, ease: EASE }}
                          className={cn('flex gap-2 items-end', mine ? 'justify-end' : 'justify-start')}
                        >
                          {!mine && <Avatar name={m.sender_name} src={m.sender_avatar} size={28} />}
                          <div className={cn(
                            'max-w-[78%] sm:max-w-[70%] px-3.5 py-2.5 border',
                            mine
                              ? 'rounded-[20px] rounded-br-[8px] text-marfim-50 border-white/15 bg-gradient-to-b from-sage-500/95 to-sage-600/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_24px_-14px_rgba(15,51,56,0.75)]'
                              : 'rounded-[20px] rounded-bl-[8px] text-ink-700 bg-white/60 dark:bg-white/[0.07] border-white/75 dark:border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_8px_20px_-14px_rgba(14,42,51,0.35)] dark:shadow-[inset_0_1px_0_rgba(237,228,211,0.08)]',
                            pending && 'opacity-70'
                          )}>
                            {!mine && (
                              <div className="text-[11px] font-medium mb-0.5 text-sage-600">
                                {m.sender_name}
                              </div>
                            )}
                            <div className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                              {m.body}
                            </div>
                            <div className={cn(
                              'font-mono text-[10px] tracking-[0.04em] tabular-nums mt-1 text-right',
                              mine ? 'text-marfim-100/75' : 'text-ink-400'
                            )}>
                              {pending ? 'enviando…' : formatTime(m.created_at)}
                            </div>
                          </div>
                        </motion.div>
                      )
                    })}
                  </div>

                  {/* Composer — pílula de vidro */}
                  <div className="px-3 sm:px-4 pb-3 sm:pb-4 pt-2">
                    <div className="flex items-end gap-2 rounded-[26px] pl-4 pr-1.5 py-1.5 bg-white/55 dark:bg-white/[0.06] border border-white/75 dark:border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_10px_28px_-16px_rgba(14,42,51,0.4)] dark:shadow-[inset_0_1px_0_rgba(237,228,211,0.08)] transition-[border-color,box-shadow] duration-mh-fast ease-mh focus-within:border-clay-400/50 focus-within:shadow-[0_0_0_4px_var(--color-focus)]">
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
                        aria-label="Mensagem"
                        rows={1}
                        style={{ resize: 'none', maxHeight: 120 }}
                        className="flex-1 min-w-0 py-2 text-sm text-ink-700 placeholder:text-ink-400 !bg-transparent !border-0 !shadow-none !outline-none focus:!shadow-none"
                      />
                      <button
                        type="button"
                        onClick={sendMessage}
                        disabled={!composerText.trim() || sending}
                        aria-label="Enviar"
                        className="cc-btn-primary !p-0 w-10 h-10 shrink-0"
                      >
                        <Send size={16} strokeWidth={1.5} />
                      </button>
                    </div>
                    <p className="hidden md:block mono-label !text-[10px] mt-1.5 px-4">
                      Enter envia · Shift+Enter quebra linha
                    </p>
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
      <AnimatePresence>
        {showNew && (
          <motion.div
            key="new-chat"
            role="dialog"
            aria-modal="true"
            aria-label="Nova conversa"
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:px-4 bg-ink-900/55"
            onClick={() => setShowNew(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: rich ? 0.2 : 0 }}
          >
            <motion.div
              onClick={e => e.stopPropagation()}
              className="glass-strong liquid-edge relative w-full max-w-md rounded-[28px] p-5 sm:p-6"
              initial={rich ? { opacity: 0, y: 16, scale: 0.97 } : false}
              animate={{ opacity: 1, y: 0, scale: 1, transitionEnd: { transform: 'none' } }}
              exit={rich ? { opacity: 0, y: 10, scale: 0.98 } : undefined}
              transition={{ duration: 0.26, ease: EASE }}
            >
              <div className="flex items-center gap-3 mb-5">
                <span className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-sage-600 bg-sage-500/10 border border-sage-500/20">
                  <Users size={18} strokeWidth={1.5} />
                </span>
                <div className="flex-1 min-w-0">
                  <p className="kicker">Chat</p>
                  <h2 className="font-display text-[22px] leading-tight text-ink-700">Nova conversa</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNew(false)}
                  aria-label="Fechar"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-ink-400 hover:text-ink-700 hover:bg-white/40 dark:hover:bg-white/[0.06] transition-colors"
                >
                  <X size={18} strokeWidth={1.5} />
                </button>
              </div>

              {/* Tabs */}
              <div role="tablist" className="grid grid-cols-2 gap-1 mb-4 p-1 rounded-full bg-ink-700/[0.05] dark:bg-white/[0.05] border border-[color:var(--glass-border-soft)]">
                {([
                  { id: 'people', label: 'Pessoas' },
                  { id: 'sectors', label: 'Grupos por setor' },
                ] as const).map(tab => {
                  const selected = newTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setNewTab(tab.id)}
                      className={cn(
                        'relative px-3 py-2 text-xs font-medium rounded-full transition-colors duration-mh-fast ease-mh',
                        selected ? 'text-ink-700' : 'text-ink-400 hover:text-ink-700'
                      )}
                    >
                      {selected && (
                        rich ? (
                          <motion.span
                            layoutId="chat-new-tab"
                            aria-hidden
                            className="absolute inset-0 rounded-full mh-nav-pill"
                            transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                          />
                        ) : (
                          <span aria-hidden className="absolute inset-0 rounded-full mh-nav-pill" />
                        )
                      )}
                      <span className="relative">{tab.label}</span>
                    </button>
                  )
                })}
              </div>

              <div className="max-h-[50vh] overflow-y-auto -mx-2">
                {newTab === 'people' ? (
                  otherProfiles.length === 0 ? (
                    <div className="px-2 py-6 text-center text-sm text-ink-400">
                      Nenhum outro membro nesta propriedade.
                    </div>
                  ) : otherProfiles.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => startDirect(p.id)}
                      className="group w-full text-left px-2 py-2.5 flex items-center gap-3 rounded-[16px] hover:bg-white/45 dark:hover:bg-white/[0.05] transition-colors duration-mh-fast ease-mh"
                    >
                      <Avatar name={p.name} src={p.avatar} size={38} />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-ink-700 truncate">{p.name}</div>
                        <div className="mono-label !text-[10px] mt-0.5 truncate">
                          {p.role}{p.staff_role ? ` · ${p.staff_role}` : ''}
                        </div>
                      </div>
                      <MessageCircle size={16} strokeWidth={1.5} className="text-ink-300 opacity-0 group-hover:opacity-100 transition-opacity duration-mh-fast" />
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
                          'w-full text-left px-2 py-2.5 flex items-center gap-3 rounded-[16px]',
                          'transition-colors duration-mh-fast ease-mh',
                          enabled && !busy
                            ? 'hover:bg-white/45 dark:hover:bg-white/[0.05] cursor-pointer'
                            : 'opacity-50 cursor-not-allowed'
                        )}
                      >
                        <span aria-hidden className="w-[38px] h-[38px] rounded-full flex items-center justify-center flex-shrink-0 text-sage-600 bg-sage-500/10 border border-sage-500/20">
                          {s.icon}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-ink-700">{s.label}</div>
                          <div className="mono-label !text-[10px] mt-0.5">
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
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
