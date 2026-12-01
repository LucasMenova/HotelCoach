'use client'

/**
 * Rooming list — view consolidada do dia.
 *
 * Recepção usa pra ver na entrada do turno: quem vai chegar, quem vai
 * sair, quem está hospedado. Inclui flags relevantes (habitué, incógnito,
 * pré-check-in feito, saldo a fechar).
 *
 * Mobius Hotel v3 — aurora + card-glass, abas em pílula.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  LogIn, LogOut, Bed, Heart, EyeOff, FileCheck, AlertCircle,
  Phone, Calendar, ChevronDown,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import Link from 'next/link'
import { whatsappUrl, displayPhone } from '@/lib/whatsapp'

type Arrival = {
  reservation_id: string; confirmation_code: string;
  guest_name: string; is_habitue: boolean; guest_phone: string | null;
  room_number: string | null; room_type: string | null;
  check_in_date: string; check_out_date: string;
  arrival_time_estimate: string | null;
  adults: number; children: number;
  has_pre_checkin: boolean;
  special_requests: string | null;
}

type Departure = {
  reservation_id: string; confirmation_code: string;
  guest_name: string; guest_phone: string | null;
  room_number: string | null;
  check_in_date: string; check_out_date: string;
  has_balance: boolean; balance: number;
}

type InHouse = {
  reservation_id: string; confirmation_code: string;
  guest_name: string; is_habitue: boolean; is_incognito: boolean;
  room_number: string | null; room_type: string | null;
  check_in_date: string; check_out_date: string;
  adults: number; children: number;
  special_requests: string | null;
}

type Tab = 'arrivals' | 'in_house' | 'departures'

function todayYmd(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function RoomingListPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [date, setDate] = useState(todayYmd())
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Tab>('arrivals')
  const [arrivals, setArrivals] = useState<Arrival[]>([])
  const [departures, setDepartures] = useState<Departure[]>([])
  const [inHouse, setInHouse] = useState<InHouse[]>([])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('rooming_list', {
        p_property_id: propertyId,
        p_target_date: date,
      })
      if (error) { toast.error(error.message); return }
      const result = data as {
        ok: boolean
        arrivals: Arrival[]
        departures: Departure[]
        in_house: InHouse[]
      }
      if (result.ok) {
        setArrivals(result.arrivals)
        setDepartures(result.departures)
        setInHouse(result.in_house)
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, date])

  usePageBootstrap(load, setLoading)

  const isToday = date === todayYmd()

  return (
    <div className="min-h-screen">
      <Header title="Rooming list" />
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 md:px-10 py-6 md:py-8 space-y-5">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">
              {isToday ? 'Hoje' : new Date(date + 'T00:00:00').toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'long' })}
            </p>
            <h1 className="font-display text-[34px] md:text-mh-display-l leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">Rooming list</h1>
            <p className="mono-label !normal-case !tracking-[0.03em] !text-[12px] mt-3 tabular-nums">
              {arrivals.length} chegada{arrivals.length !== 1 && 's'}
              {' · '}
              {departures.length} saída{departures.length !== 1 && 's'}
              {' · '}
              {inHouse.length} in-house
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Calendar size={14} strokeWidth={1.5} className="text-ink-400" aria-hidden />
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="input !w-auto !rounded-full !py-2 font-mono tabular-nums"
              aria-label="Data"
            />
          </div>
        </Reveal>

        <div className="inline-flex gap-1 p-1 rounded-full glass-subtle" role="tablist">
          <TabButton active={tab === 'arrivals'} onClick={() => setTab('arrivals')}
            icon={<LogIn size={13} strokeWidth={1.5} />} label="Chegadas" count={arrivals.length} />
          <TabButton active={tab === 'in_house'} onClick={() => setTab('in_house')}
            icon={<Bed size={13} strokeWidth={1.5} />} label="In-house" count={inHouse.length} />
          <TabButton active={tab === 'departures'} onClick={() => setTab('departures')}
            icon={<LogOut size={13} strokeWidth={1.5} />} label="Saídas" count={departures.length} />
        </div>

        {loading ? (
          <div className="card-glass divide-y divide-bone-200 overflow-hidden" aria-busy="true">
            <span className="sr-only">Carregando…</span>
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="p-4 flex items-center gap-3">
                <div className="w-11 h-11 rounded-full skeleton-shimmer bg-bone-200" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-44 rounded-full skeleton-shimmer bg-bone-200" />
                  <div className="h-2.5 w-60 max-w-full rounded-full skeleton-shimmer bg-bone-200" />
                </div>
              </div>
            ))}
          </div>
        ) : tab === 'arrivals' ? (
          arrivals.length === 0
            ? <EmptyHere msg="Sem chegadas pra esta data." />
            : <div className="card-glass divide-y divide-bone-200 overflow-hidden">
                {arrivals.map(a => (
                  <ArrivalRow key={a.reservation_id} a={a} hotelName={currentProperty?.name} />
                ))}
              </div>
        ) : tab === 'in_house' ? (
          inHouse.length === 0
            ? <EmptyHere msg="Ninguém hospedado nesta data." />
            : <div className="card-glass divide-y divide-bone-200 overflow-hidden">
                {inHouse.map(h => <InHouseRow key={h.reservation_id} h={h} />)}
              </div>
        ) : (
          departures.length === 0
            ? <EmptyHere msg="Sem saídas pra esta data." />
            : <div className="card-glass divide-y divide-bone-200 overflow-hidden">
                {departures.map(d => <DepartureRow key={d.reservation_id} d={d} />)}
              </div>
        )}
      </div>
    </div>
  )
}

function TabButton({
  active, onClick, icon, label, count,
}: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; count: number }) {
  return (
    <button
      onClick={onClick}
      role="tab"
      aria-selected={active}
      className={cn(
        'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm transition-colors duration-mh-fast ease-mh',
        active ? 'mh-nav-pill text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700',
      )}
    >
      {icon}
      <span>{label}</span>
      <span className={cn('text-[10.5px] font-mono tabular-nums', active ? 'text-sage-600' : 'text-ink-300')}>{count}</span>
    </button>
  )
}

function EmptyHere({ msg }: { msg: string }) {
  return (
    <div className="card-glass">
      <EmptyState title="Nada requer você." description={msg} />
    </div>
  )
}

function ArrivalRow({ a, hotelName }: { a: Arrival; hotelName?: string }) {
  return (
    <div className="group px-4 py-3 sm:px-5 hover:bg-sage-500/[0.05] transition-colors duration-mh-fast ease-mh">
      <div className="flex items-start gap-3 flex-wrap">
        {/* Link e WhatsApp são irmãos: <a> dentro de <Link> é HTML inválido. */}
        <Link href={`/manager/reservations/${a.reservation_id}`} className="flex items-start gap-3 flex-1 min-w-0">
        <div className="w-11 h-11 rounded-full bg-gradient-to-br from-sage-400 to-sage-600 text-bone-50 flex items-center justify-center font-display text-lg shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]">
          {a.guest_name.charAt(0).toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-medium text-ink-700 group-hover:text-sage-600 transition-colors duration-mh-fast">{a.guest_name}</p>
            {a.is_habitue && (
              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-clay-50 text-clay-600 border border-clay-200">
                <Heart size={9} strokeWidth={1.5} />Habitué
              </span>
            )}
            {a.has_pre_checkin && (
              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-status-ready-soft text-status-ready-text border border-status-ready-border">
                <FileCheck size={9} strokeWidth={1.5} />Pré-check-in
              </span>
            )}
            <span className="mono-label !text-[10.5px]">{a.confirmation_code}</span>
          </div>
          <div className="text-xs text-ink-500 mt-1 flex items-center gap-3 flex-wrap">
            {a.room_number && <span className="font-mono font-medium text-ink-700 px-1.5 py-px rounded-md bg-bone-100">{a.room_number}</span>}
            {a.room_type && <span>{a.room_type}</span>}
            <span>{a.adults} adulto{a.adults !== 1 && 's'}{a.children > 0 && ` · ${a.children} criança${a.children !== 1 ? 's' : ''}`}</span>
            <span className="font-mono tabular-nums text-ink-400">{a.arrival_time_estimate ?? 'horário não informado'}</span>
          </div>
          {a.special_requests && (
            <p className="text-[12px] text-clay-600 mt-1.5 inline-flex items-start gap-1">
              <AlertCircle size={11} strokeWidth={1.5} className="flex-shrink-0 mt-0.5" />
              {a.special_requests}
            </p>
          )}
        </div>
        </Link>
        {a.guest_phone && (
          <a
            href={whatsappUrl(a.guest_phone, `Olá ${a.guest_name.split(' ')[0]}, aqui é da recepção do ${hotelName ?? 'hotel'}. Aguardo sua chegada!`)}
            target="_blank"
            rel="noopener noreferrer"
            className="tap-press text-[11px] font-mono tabular-nums inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sage-500/[0.08] text-sage-600 border border-sage-500/20 hover:bg-sage-500/[0.14] transition-colors duration-mh-fast flex-shrink-0"
          >
            <Phone size={11} strokeWidth={1.5} />
            {displayPhone(a.guest_phone)}
          </a>
        )}
      </div>
    </div>
  )
}

function InHouseRow({ h }: { h: InHouse }) {
  return (
    <Link
      href={`/manager/reservations/${h.reservation_id}`}
      className="group block px-4 py-3 sm:px-5 hover:bg-sage-500/[0.05] transition-colors duration-mh-fast ease-mh"
    >
      <div className="flex items-center gap-3 flex-wrap">
        <span className="w-11 h-11 rounded-[12px] bg-bone-100 border border-bone-200 flex items-center justify-center text-[14px] font-mono text-ink-700 font-medium tabular-nums flex-shrink-0">
          {h.room_number ?? '—'}
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm text-ink-700 font-medium group-hover:text-sage-600 transition-colors duration-mh-fast">{h.guest_name}</p>
            {h.is_habitue && (
              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-clay-50 text-clay-600 border border-clay-200">
                <Heart size={9} strokeWidth={1.5} />
              </span>
            )}
            {h.is_incognito && (
              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-status-alert-soft text-status-alert-text border border-status-alert-border">
                <EyeOff size={9} strokeWidth={1.5} />
              </span>
            )}
          </div>
          <div className="text-xs text-ink-500 mt-0.5 font-mono tabular-nums">
            {new Date(h.check_in_date).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
            {' → '}
            {new Date(h.check_out_date).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
            {' · '}{h.room_type ?? '—'}
          </div>
        </div>
      </div>
    </Link>
  )
}

function DepartureRow({ d }: { d: Departure }) {
  return (
    <Link
      href={`/manager/reservations/${d.reservation_id}`}
      className="group block px-4 py-3 sm:px-5 hover:bg-sage-500/[0.05] transition-colors duration-mh-fast ease-mh"
    >
      <div className="flex items-center gap-3 flex-wrap">
        <span className="w-11 h-11 rounded-[12px] bg-bone-100 border border-bone-200 flex items-center justify-center text-[14px] font-mono text-ink-700 font-medium tabular-nums flex-shrink-0">
          {d.room_number ?? '—'}
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm text-ink-700 font-medium group-hover:text-sage-600 transition-colors duration-mh-fast">{d.guest_name}</p>
          <p className="mono-label !text-[10.5px] mt-0.5">{d.confirmation_code}</p>
        </div>
        {d.has_balance ? (
          <span className="text-[11px] font-mono inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-clay-50 text-clay-600 border border-clay-200 flex-shrink-0 tabular-nums">
            <AlertCircle size={11} strokeWidth={1.5} />
            R$ {Number(d.balance).toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
          </span>
        ) : (
          <span className="text-[11px] text-sage-600 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-status-ready-soft border border-status-ready-border">
            <FileCheck size={11} strokeWidth={1.5} />
            Saldo zero
          </span>
        )}
      </div>
    </Link>
  )
}
