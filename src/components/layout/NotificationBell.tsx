'use client'

/**
 * NotificationBell — sino de notificações real-time via Supabase Realtime.
 *
 * Inscrição em INSERT no event_log filtrado por property_id. Mostra as
 * 20 mais recentes num popover de vidro (glass-strong). Marca como lida ao abrir.
 * O gatilho expõe aria-expanded — o vidro do topbar sobe z-index com isso.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  Bell, CheckCheck, Home, Wrench, DollarSign, BedDouble,
  CheckCircle2, Users, Wallet, Star, Sparkles, AlertTriangle,
} from 'lucide-react'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { useFx } from '@/components/fx/FxProvider'
import { supabase } from '@/lib/supabase'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Event = {
  id: string
  event_type: string
  property_id: string | null
  payload: any
  created_at: string
  entity_type: string | null
  entity_id: string | null
}

const EVENT_ICON: Record<string, React.ReactNode> = {
  reservation: <BedDouble size={14} strokeWidth={1.5} />,
  folio: <Wallet size={14} strokeWidth={1.5} />,
  fb: <Wallet size={14} strokeWidth={1.5} />,
  spa: <Sparkles size={14} strokeWidth={1.5} />,
  mob: <Home size={14} strokeWidth={1.5} />,
  maintenance: <Wrench size={14} strokeWidth={1.5} />,
  housekeeping: <CheckCircle2 size={14} strokeWidth={1.5} />,
  payment: <DollarSign size={14} strokeWidth={1.5} />,
  alert: <AlertTriangle size={14} strokeWidth={1.5} />,
  guest: <Users size={14} strokeWidth={1.5} />,
  review: <Star size={14} strokeWidth={1.5} />,
}

function eventIcon(t: string): React.ReactNode {
  const prefix = t.split('.')[0]
  return EVENT_ICON[prefix] || <Bell size={14} strokeWidth={1.5} />
}

function eventLabel(t: string, payload: any): string {
  const map: Record<string, string> = {
    'reservation.checked_in': `Check-in · quarto ${payload?.room_number || ''}`,
    'reservation.checked_out': 'Check-out concluído',
    'reservation.created': 'Nova reserva',
    'reservation.cancelled': 'Reserva cancelada',
    'folio.payment_received': `Pagamento ${payload?.amount ? `R$ ${payload.amount}` : ''} recebido`,
    'folio.voided': 'Folio item estornado',
    'fb.order_opened': `Comanda aberta · mesa ${payload?.table || ''} (${payload?.outlet || ''})`,
    'fb.order_closed': `Comanda fechada · R$ ${payload?.total || ''}`,
    'spa.appointment_completed': `Spa concluído · ${payload?.treatment || ''}`,
    'mob.ride_completed': `Corrida concluída · R$ ${payload?.total || ''}`,
    'maintenance.ticket_opened': `Manutenção · ${payload?.priority === 'urgent' ? 'urgente · ' : ''}${payload?.area || ''}`,
    'housekeeping.task_completed': `Quarto limpo · ${payload?.room || ''}`,
  }
  return map[t] || t.replace(/_/g, ' ').replace(/\./g, ' · ')
}

function eventLink(e: Event, isStaff: boolean): string {
  if (isStaff) {
    if (e.entity_type === 'maintenance_ticket') return `/staff/tickets/${e.entity_id}`
    return '/staff'
  }
  if (e.entity_type === 'reservation') return `/manager/reservations/${e.entity_id}`
  if (e.entity_type === 'folio') return `/manager/financial`
  if (e.entity_type === 'order' && e.payload?.outlet_id) return `/manager/fb/${e.payload.outlet_id}`
  if (e.entity_type === 'appointment') return `/manager/spa`
  if (e.entity_type === 'ride') return `/manager/mobius`
  if (e.entity_type === 'maintenance_ticket') return `/manager/maintenance/${e.entity_id}`
  return '/manager'
}

export function NotificationBell() {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { currentUser } = useAuth()
  const isStaff = currentUser?.role === 'staff'

  const [events, setEvents] = useState<Event[]>([])
  const [readIds, setReadIds] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const { mode } = useFx()
  const reduce = useReducedMotion()
  const rich = mode === 'full' && !reduce

  // Carga inicial — 20 últimos eventos
  const loadInitial = useCallback(async () => {
    if (!propertyId) return
    const { data } = await supabase
      .from('event_log')
      .select('id, event_type, property_id, payload, created_at, entity_type, entity_id')
      .eq('property_id', propertyId)
      .order('created_at', { ascending: false })
      .limit(20)
    setEvents((data ?? []) as Event[])

    // Carrega readIds do localStorage
    try {
      const stored = localStorage.getItem(`notif-read-${propertyId}`)
      if (stored) setReadIds(new Set(JSON.parse(stored)))
    } catch {}
  }, [propertyId])

  useEffect(() => { loadInitial() }, [loadInitial])

  // Subscription real-time
  useEffect(() => {
    if (!propertyId) return
    const channel = supabase
      .channel(`event_log:${propertyId}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'event_log', filter: `property_id=eq.${propertyId}` },
        (payload) => {
          const ev = payload.new as Event
          setEvents(prev => [ev, ...prev].slice(0, 20))
        })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [propertyId])

  function markAllRead() {
    const newSet = new Set(events.map(e => e.id))
    setReadIds(newSet)
    try {
      localStorage.setItem(`notif-read-${propertyId}`, JSON.stringify(Array.from(newSet)))
    } catch {}
  }

  function markRead(id: string) {
    const newSet = new Set(readIds)
    newSet.add(id)
    setReadIds(newSet)
    try {
      localStorage.setItem(`notif-read-${propertyId}`, JSON.stringify(Array.from(newSet)))
    } catch {}
  }

  // Click outside
  useEffect(() => {
    if (!open) return
    function handle(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handle)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', handle)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const unread = events.filter(e => !readIds.has(e.id))
  const unreadCount = unread.length

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-label={unreadCount > 0 ? `Notificações · ${unreadCount} novas` : 'Notificações'}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          'relative w-10 h-10 flex items-center justify-center rounded-full border transition-[background-color,border-color,color] duration-mh-fast ease-mh tap-press',
          open
            ? 'bg-[color:var(--glass-bg-strong)] border-[color:var(--glass-border)] text-ink-700'
            : 'border-transparent text-ink-600 hover:bg-white/45 dark:hover:bg-white/[0.06] hover:border-[color:var(--glass-border)]',
        )}
      >
        <Bell size={18} strokeWidth={1.5} />
        <AnimatePresence>
          {unreadCount > 0 && (
            <motion.span
              key="badge"
              initial={rich ? { scale: 0 } : false}
              animate={{ scale: 1 }}
              exit={rich ? { scale: 0 } : undefined}
              transition={{ type: 'spring', stiffness: 500, damping: 26 }}
              className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-clay-500 text-marfim-50 text-[10px] font-mono tabular-nums flex items-center justify-center ring-2 ring-[color:var(--color-surface)]"
            >
              {unreadCount > 9 ? '9+' : unreadCount}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            key="notif-popover"
            role="dialog"
            aria-label="Atividade recente"
            initial={rich ? { opacity: 0, y: -8, scale: 0.97 } : false}
            animate={{ opacity: 1, y: 0, scale: 1, transitionEnd: { transform: 'none' } }}
            exit={rich ? { opacity: 0, y: -6, scale: 0.98, transition: { duration: 0.14 } } : undefined}
            transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            style={{ transformOrigin: 'top right' }}
            className="absolute right-0 mt-2 w-[380px] max-w-[calc(100vw-2rem)] glass-strong rounded-[22px] shadow-glass-lg z-50 overflow-hidden"
          >
            <div className="px-4 pt-4 pb-3 border-b border-[color:var(--glass-border-soft)] flex items-end justify-between gap-3">
              <div>
                <p className="kicker">Atividade recente</p>
                <p className="font-display text-[20px] leading-tight text-ink-700 mt-1">
                  {unreadCount > 0 ? `${unreadCount} ${unreadCount === 1 ? 'nova' : 'novas'}` : 'Tudo lido.'}
                </p>
              </div>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="cc-btn-ghost !px-3 !py-1.5 !text-[12px]"
                >
                  <CheckCheck size={14} strokeWidth={1.5} />
                  Marcar tudo
                </button>
              )}
            </div>
            <div className="max-h-[420px] overflow-y-auto p-1.5">
              {events.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <span className="mx-auto w-11 h-11 rounded-full flex items-center justify-center text-ink-400 bg-white/50 dark:bg-white/[0.06] border border-white/70 dark:border-white/10">
                    <Bell size={18} strokeWidth={1.5} />
                  </span>
                  <p className="font-display text-[18px] text-ink-700 mt-4">Nada novo.</p>
                  <p className="mono-label !text-[10px] mt-1">eventos do hotel aparecem aqui</p>
                </div>
              ) : events.map((e, i) => {
                const isRead = readIds.has(e.id)
                return (
                  <motion.div
                    key={e.id}
                    initial={rich ? { opacity: 0, y: -4 } : false}
                    animate={{ opacity: 1, y: 0, transitionEnd: { transform: 'none' } }}
                    transition={{ duration: 0.2, delay: rich ? Math.min(i, 8) * 0.025 : 0, ease: [0.2, 0.8, 0.2, 1] }}
                  >
                    <Link
                      href={eventLink(e, isStaff)}
                      onClick={() => { markRead(e.id); setOpen(false) }}
                      className={cn(
                        'group flex items-start gap-3 px-2.5 py-2.5 rounded-[16px] transition-colors duration-mh-fast ease-mh',
                        isRead ? 'hover:bg-white/45 dark:hover:bg-white/[0.05]' : 'bg-clay-400/[0.06] hover:bg-clay-400/[0.1]',
                      )}
                    >
                      <span className={cn(
                        'w-8 h-8 rounded-full flex items-center justify-center shrink-0 border transition-colors duration-mh-fast',
                        !isRead
                          ? 'bg-clay-400/10 border-clay-400/25 text-clay-600'
                          : 'bg-white/50 dark:bg-white/[0.06] border-white/70 dark:border-white/10 text-ink-400 group-hover:text-ink-600',
                      )}>
                        {eventIcon(e.event_type)}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className={cn('text-sm leading-snug', isRead ? 'text-ink-500' : 'text-ink-700 font-medium')}>
                          {eventLabel(e.event_type, e.payload)}
                        </div>
                        <div className="font-mono text-[10.5px] tabular-nums text-ink-400 mt-0.5">
                          {new Date(e.created_at).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>
                      {!isRead && <span className="w-2 h-2 rounded-full bg-clay-500 mt-2 shrink-0 shadow-[0_0_8px_rgba(217,98,28,0.6)]" aria-label="não lida" />}
                    </Link>
                  </motion.div>
                )
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
