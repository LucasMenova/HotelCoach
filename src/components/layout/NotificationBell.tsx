'use client'

/**
 * NotificationBell — sino de notificações real-time via Supabase Realtime.
 *
 * Inscrição em INSERT no event_log filtrado por property_id. Mostra as
 * 20 mais recentes em dropdown editorial DOMUS. Marca como lida ao abrir.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  Bell, Check, Home, Package, Wrench, DollarSign, BedDouble,
  CheckCircle2, Clock, Users, Wallet, Star, Sparkles, AlertTriangle,
} from 'lucide-react'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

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
    'maintenance.ticket_opened': `Manutenção · ${payload?.priority === 'urgent' ? '⚠ urgente · ' : ''}${payload?.area || ''}`,
    'housekeeping.task_completed': `Quarto limpo · ${payload?.room || ''}`,
  }
  return map[t] || t.replace(/_/g, ' ').replace(/\./g, ' · ')
}

function eventLink(e: Event): string {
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

  const [events, setEvents] = useState<Event[]>([])
  const [readIds, setReadIds] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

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
    document.addEventListener('mousedown', handle)
    return () => document.removeEventListener('mousedown', handle)
  }, [open])

  const unread = events.filter(e => !readIds.has(e.id))
  const unreadCount = unread.length

  return (
    <div className="relative" ref={dropdownRef}>
      <button onClick={() => setOpen(!open)}
        className="relative p-2 hover:bg-bone-100 rounded-full transition-colors"
        aria-label="Notificações">
        <Bell size={18} strokeWidth={1.5} className="text-ink-600" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-clay-500 text-white text-[10px] font-mono flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[380px] max-w-[calc(100vw-2rem)] card-luxury shadow-xl z-50 overflow-hidden">
          <div className="p-4 border-b border-bone-200 flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-ink-400">Atividade recente</div>
              <div className="font-display text-base text-ink-700">
                {unreadCount > 0 ? `${unreadCount} ${unreadCount === 1 ? 'novo' : 'novos'}` : 'Tudo lido'}
              </div>
            </div>
            {unreadCount > 0 && (
              <button onClick={markAllRead}
                className="text-[11px] text-ink-500 hover:text-ink-700 inline-flex items-center gap-1">
                <Check size={12} strokeWidth={1.5} />Marcar tudo
              </button>
            )}
          </div>
          <div className="max-h-[400px] overflow-y-auto">
            {events.length === 0 ? (
              <div className="p-6 text-center">
                <Bell size={24} strokeWidth={1.5} className="mx-auto text-ink-200 mb-2" />
                <div className="text-xs text-ink-400">Sem notificações ainda.</div>
              </div>
            ) : events.map(e => {
              const isRead = readIds.has(e.id)
              return (
                <Link key={e.id} href={eventLink(e)} onClick={() => { markRead(e.id); setOpen(false) }}
                  className={cn('flex items-start gap-3 p-3 border-b border-bone-100 last:border-0 hover:bg-bone-50 transition-colors',
                    !isRead && 'bg-clay-50/30')}>
                  <span className={cn('w-7 h-7 rounded-full flex items-center justify-center shrink-0',
                    !isRead ? 'bg-clay-100 text-clay-700' : 'bg-bone-100 text-ink-500')}>
                    {eventIcon(e.event_type)}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-ink-700">{eventLabel(e.event_type, e.payload)}</div>
                    <div className="text-[10px] text-ink-400 mt-0.5">
                      {new Date(e.created_at).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                  {!isRead && <span className="w-2 h-2 rounded-full bg-clay-500 mt-1.5 shrink-0" />}
                </Link>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
