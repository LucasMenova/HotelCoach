'use client'

/**
 * Rooming list — view consolidada do dia.
 *
 * Recepção usa pra ver na entrada do turno: quem vai chegar, quem vai
 * sair, quem está hospedado. Inclui flags relevantes (habitué, incógnito,
 * pré-check-in feito, saldo a fechar).
 *
 * Padrão DOMUS — glass-canvas + card-glass.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  LogIn, LogOut, Bed, Heart, EyeOff, FileCheck, AlertCircle,
  Phone, Calendar, ChevronDown,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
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
    const { data, error } = await supabase.rpc('rooming_list', {
      p_property_id: propertyId,
      p_target_date: date,
    })
    if (error) { toast.error(error.message); setLoading(false); return }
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
    setLoading(false)
  }, [propertyId, date])

  usePageBootstrap(load, setLoading)

  const isToday = date === todayYmd()

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Rooming list" />
      <div className="mx-auto max-w-[1200px] px-6 md:px-10 py-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Rooming list</h1>
            <p className="text-sm text-ink-500 mt-1">
              {isToday ? 'Hoje' : new Date(date + 'T00:00:00').toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'long' })}
              {' · '}
              {arrivals.length} chegada{arrivals.length !== 1 && 's'}
              {' · '}
              {departures.length} saída{departures.length !== 1 && 's'}
              {' · '}
              {inHouse.length} {inHouse.length === 1 ? 'in-house' : 'in-house'}
            </p>
          </div>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="input max-w-fit"
          />
        </div>

        <div className="card-glass p-1 inline-flex gap-1">
          <TabButton active={tab === 'arrivals'} onClick={() => setTab('arrivals')}
            icon={<LogIn size={13} strokeWidth={1.5} />} label="Chegadas" count={arrivals.length} />
          <TabButton active={tab === 'in_house'} onClick={() => setTab('in_house')}
            icon={<Bed size={13} strokeWidth={1.5} />} label="In-house" count={inHouse.length} />
          <TabButton active={tab === 'departures'} onClick={() => setTab('departures')}
            icon={<LogOut size={13} strokeWidth={1.5} />} label="Saídas" count={departures.length} />
        </div>

        {loading ? (
          <div className="card-glass p-12 text-center text-sm text-ink-500">Carregando…</div>
        ) : tab === 'arrivals' ? (
          arrivals.length === 0
            ? <EmptyHere msg="Sem chegadas pra esta data." />
            : <div className="card-glass divide-y divide-cc-border">
                {arrivals.map(a => (
                  <ArrivalRow key={a.reservation_id} a={a} hotelName={currentProperty?.name} />
                ))}
              </div>
        ) : tab === 'in_house' ? (
          inHouse.length === 0
            ? <EmptyHere msg="Ninguém hospedado nesta data." />
            : <div className="card-glass divide-y divide-cc-border">
                {inHouse.map(h => <InHouseRow key={h.reservation_id} h={h} />)}
              </div>
        ) : (
          departures.length === 0
            ? <EmptyHere msg="Sem saídas pra esta data." />
            : <div className="card-glass divide-y divide-cc-border">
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
      className={cn(
        'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm transition',
        active ? 'bg-ink-700 text-bone-50 shadow-sm' : 'text-ink-600 hover:bg-bone-100/60',
      )}
    >
      {icon}
      <span>{label}</span>
      <span className={cn('text-[10px] font-mono', active ? 'text-bone-50/70' : 'text-ink-400')}>{count}</span>
    </button>
  )
}

function EmptyHere({ msg }: { msg: string }) {
  return (
    <div className="card-glass p-12 text-center">
      <p className="font-display text-lg text-ink-600 mb-1">Nada requer você.</p>
      <p className="text-sm text-ink-500">{msg}</p>
    </div>
  )
}

function ArrivalRow({ a, hotelName }: { a: Arrival; hotelName?: string }) {
  return (
    <Link
      href={`/manager/reservations/${a.reservation_id}`}
      className="block p-3 hover:bg-bone-100/40 transition"
    >
      <div className="flex items-start gap-3 flex-wrap">
        <div className="w-11 h-11 rounded-full bg-gradient-to-br from-sage-200 to-sage-400 text-sage-900 flex items-center justify-center font-display text-lg shrink-0 shadow-sm">
          {a.guest_name.charAt(0).toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-medium text-ink-700">{a.guest_name}</p>
            {a.is_habitue && (
              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-clay-50 text-clay-700 border border-clay-200">
                <Heart size={9} strokeWidth={1.5} />Habitué
              </span>
            )}
            {a.has_pre_checkin && (
              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-sage-50 text-sage-800 border border-sage-200">
                <FileCheck size={9} strokeWidth={1.5} />Pré-check-in
              </span>
            )}
            <span className="text-xs text-ink-400 font-mono">{a.confirmation_code}</span>
          </div>
          <div className="text-xs text-ink-500 mt-1 flex items-center gap-3 flex-wrap">
            {a.room_number && <span className="font-mono">#{a.room_number}</span>}
            {a.room_type && <span>{a.room_type}</span>}
            <span>{a.adults} adulto{a.adults !== 1 && 's'}{a.children > 0 && ` · ${a.children} criança${a.children !== 1 ? 's' : ''}`}</span>
            <span>{a.arrival_time_estimate ?? 'horário não informado'}</span>
          </div>
          {a.special_requests && (
            <p className="text-[11px] text-clay-700 italic mt-1 inline-flex items-start gap-1">
              <AlertCircle size={11} strokeWidth={1.5} className="flex-shrink-0 mt-0.5" />
              {a.special_requests}
            </p>
          )}
        </div>
        {a.guest_phone && (
          <a
            href={whatsappUrl(a.guest_phone, `Olá ${a.guest_name.split(' ')[0]}, aqui é da recepção do ${hotelName ?? 'hotel'}. Aguardo sua chegada!`)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-[11px] inline-flex items-center gap-1 px-2 py-1 rounded-full bg-sage-50 text-sage-800 border border-sage-200 hover:bg-sage-100 flex-shrink-0"
          >
            <Phone size={11} strokeWidth={1.5} />
            {displayPhone(a.guest_phone)}
          </a>
        )}
      </div>
    </Link>
  )
}

function InHouseRow({ h }: { h: InHouse }) {
  return (
    <Link
      href={`/manager/reservations/${h.reservation_id}`}
      className="block p-3 hover:bg-bone-100/40 transition"
    >
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-sm font-mono text-ink-700 font-medium w-12 flex-shrink-0">
          #{h.room_number ?? '—'}
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm text-ink-700">{h.guest_name}</p>
            {h.is_habitue && (
              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-clay-50 text-clay-700 border border-clay-200">
                <Heart size={9} strokeWidth={1.5} />
              </span>
            )}
            {h.is_incognito && (
              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-status-alert-soft text-status-alert-text border border-status-alert-border">
                <EyeOff size={9} strokeWidth={1.5} />
              </span>
            )}
          </div>
          <div className="text-xs text-ink-500 mt-0.5">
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
      className="block p-3 hover:bg-bone-100/40 transition"
    >
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-sm font-mono text-ink-700 font-medium w-12 flex-shrink-0">
          #{d.room_number ?? '—'}
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm text-ink-700">{d.guest_name}</p>
          <p className="text-[11px] text-ink-500 font-mono">{d.confirmation_code}</p>
        </div>
        {d.has_balance ? (
          <span className="text-[11px] inline-flex items-center gap-1 px-2 py-1 rounded-full bg-clay-50 text-clay-700 border border-clay-200 flex-shrink-0 tabular-nums">
            <AlertCircle size={11} strokeWidth={1.5} />
            R$ {Number(d.balance).toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
          </span>
        ) : (
          <span className="text-[11px] text-sage-700 inline-flex items-center gap-1">
            <FileCheck size={11} strokeWidth={1.5} />
            Saldo zero
          </span>
        )}
      </div>
    </Link>
  )
}
