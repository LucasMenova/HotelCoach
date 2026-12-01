'use client'

/**
 * Venue availability — grid de disponibilidade salão × dia.
 *
 * Sprint 31.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Calendar, ChevronLeft, ChevronRight } from 'lucide-react'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Booking = {
  date: string; event_id: string; status: string;
  event_name: string; event_kind: string; event_status: string; pax: number;
}
type Venue = {
  venue_id: string; venue_name: string; capacity_max: number;
  bookings: Booking[];
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Células translúcidas: tinta da paleta com alpha, legível em claro/escuro/lite
function statusBg(eventStatus: string): string {
  return eventStatus === 'inquiry' ? 'bg-ink-300/15 border-ink-300/30 text-ink-600' :
         eventStatus === 'proposal_sent' ? 'bg-clay-400/15 border-clay-300/40 text-clay-600' :
         eventStatus === 'negotiating' ? 'bg-clay-400/25 border-clay-300/50 text-clay-600' :
         eventStatus === 'confirmed' ? 'bg-sage-500/15 border-sage-300/40 text-sage-700' :
         eventStatus === 'contract_signed' ? 'bg-sage-500/25 border-sage-300/50 text-sage-700' :
         eventStatus === 'executed' ? 'bg-sage-500/35 border-sage-400/50 text-sage-700' :
         'bg-ink-300/10 border-ink-300/20 text-ink-400'
}

const LEGEND = [
  { id: 'inquiry', label: 'Avaliação' },
  { id: 'proposal_sent', label: 'Proposta' },
  { id: 'confirmed', label: 'Confirmado' },
  { id: 'contract_signed', label: 'Contrato' },
  { id: 'executed', label: 'Realizado' },
]

export default function VenueCalendarPage() {
  const { currentUser, loading: authLoading } = useAuth()
  const { tt } = useTheme()
  const [anchor, setAnchor] = useState<Date>(() => {
    const d = new Date()
    d.setDate(1) // dia 1 do mês
    return d
  })
  const [loading, setLoading] = useState(true)
  const [venues, setVenues] = useState<Venue[]>([])

  const days = useMemo(() => {
    const arr: Date[] = []
    const start = new Date(anchor)
    const end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      arr.push(new Date(d))
    }
    return arr
  }, [anchor])

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    setLoading(true)
    const from = ymd(days[0])
    const to = ymd(days[days.length - 1])
    const { data, error } = await supabase.rpc('mice_venue_grid', { p_from: from, p_to: to })
    if (!error) setVenues(((data as { ok: boolean; venues: Venue[] })?.venues) ?? [])
    setLoading(false)
  }, [authLoading, currentUser, days])

  usePageBootstrap(load, setLoading)

  const todayYmd = ymd(new Date())
  const bookingsCount = venues.reduce((n, v) => n + v.bookings.length, 0)

  function shift(months: number) {
    const d = new Date(anchor); d.setMonth(d.getMonth() + months); setAnchor(d)
  }

  return (
    <div className="page-enter">
      <Header title={tt('events.calendar', 'Disponibilidade salões')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href="/manager/events"
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-3">
          <ArrowLeft size={13} strokeWidth={1.5} /> Eventos
        </Link>

        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">Disponibilidade · salões</p>
            <h1 key={ymd(anchor)} className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2 mb-2 first-letter:uppercase animate-fade-in">
              {anchor.toLocaleDateString(getBcpLocaleNow(), { month: 'long', year: 'numeric' })}
            </h1>
            <p className="text-sm text-ink-400">
              <span className="font-mono tabular-nums">{venues.length}</span> {venues.length === 1 ? 'salão' : 'salões'}
              {' · '}<span className="font-mono tabular-nums">{bookingsCount}</span> {bookingsCount === 1 ? 'diária reservada' : 'diárias reservadas'}
            </p>
          </div>
          <div className="glass-subtle !rounded-full flex items-center gap-1 p-1">
            <button onClick={() => shift(-1)} aria-label="Mês anterior"
              className="p-2 rounded-full hover:bg-sage-500/10 text-ink-500 tap-press transition-colors duration-mh-fast ease-mh"><ChevronLeft size={16} strokeWidth={1.5} /></button>
            <button onClick={() => setAnchor(() => { const d = new Date(); d.setDate(1); return d })}
              className="px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.08em] rounded-full hover:bg-sage-500/10 text-ink-500 tap-press transition-colors duration-mh-fast ease-mh">Hoje</button>
            <button onClick={() => shift(1)} aria-label="Próximo mês"
              className="p-2 rounded-full hover:bg-sage-500/10 text-ink-500 tap-press transition-colors duration-mh-fast ease-mh"><ChevronRight size={16} strokeWidth={1.5} /></button>
          </div>
        </Reveal>

        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-12 rounded-[20px] skeleton-shimmer" />
            {[0, 1, 2].map(i => <div key={i} className="h-14 rounded-[20px] skeleton-shimmer" />)}
            <p className="mono-label text-center">Carregando…</p>
          </div>
        ) : venues.length === 0 ? (
          <div className="card-luxury">
            <EmptyState icon={<Calendar size={28} strokeWidth={1.5} />} title="Nenhum salão configurado." meta="cadastre salões para ver a grade" />
          </div>
        ) : (
          <div className="card-luxury overflow-hidden !p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-separate border-spacing-0">
                <thead>
                  <tr>
                    <th className="text-left px-4 py-3 sticky left-0 z-10 min-w-[170px] border-b border-r border-cc-border bg-[color:var(--glass-bg-strong)] backdrop-blur-md">
                      <span className="kicker !text-[10px]">Salão</span>
                    </th>
                    {days.map(d => {
                      const isToday = ymd(d) === todayYmd
                      const weekend = [0, 6].includes(d.getDay())
                      return (
                        <th key={d.toISOString()}
                          className={cn('px-0.5 py-2 text-center min-w-[36px] border-b border-cc-border',
                            weekend && 'bg-ink-300/[0.07]', isToday && 'bg-sage-500/10')}>
                          <div className={cn('mx-auto flex h-6 w-6 items-center justify-center rounded-full font-mono text-[11px] tabular-nums',
                            isToday ? 'bg-sage-500 text-bone-50' : 'text-ink-500')}>{d.getDate()}</div>
                          <div className="font-mono text-[9px] text-ink-400 uppercase mt-0.5">
                            {d.toLocaleDateString(getBcpLocaleNow(), { weekday: 'short' }).slice(0, 3)}
                          </div>
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody>
                  {venues.map(v => (
                    <tr key={v.venue_id}>
                      <td className="px-4 py-2.5 sticky left-0 z-10 border-b border-r border-cc-border bg-[color:var(--glass-bg-strong)] backdrop-blur-md">
                        <div className="font-medium text-ink-700 text-[13px]">{v.venue_name}</div>
                        <div className="font-mono text-[10px] text-ink-400 tabular-nums">até {v.capacity_max} pax</div>
                      </td>
                      {days.map(d => {
                        const dy = ymd(d)
                        const b = v.bookings.find(b => b.date === dy)
                        const weekend = [0, 6].includes(d.getDay())
                        return (
                          <td key={d.toISOString()}
                            className={cn('border-b border-cc-border p-[3px] align-middle h-12',
                              weekend && 'bg-ink-300/[0.07]', dy === todayYmd && 'bg-sage-500/10')}>
                            {b ? (
                              <Link href={`/manager/events/${b.event_id}`}
                                className={cn('block h-full min-h-[38px] px-1 py-1 rounded-[8px] border text-[9px] leading-tight truncate transition-[filter,transform] duration-mh-fast ease-mh hover:brightness-110 active:scale-[0.97]',
                                  statusBg(b.event_status))}
                                title={`${b.event_name} · ${b.pax} pax`}>
                                {b.event_name}
                              </Link>
                            ) : (
                              <div className="h-full min-h-[38px] rounded-[8px] transition-colors duration-mh-fast ease-mh hover:bg-sage-500/5" />
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Legenda */}
        <div className="flex flex-wrap items-center gap-2">
          {LEGEND.map(l => (
            <span key={l.id} className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.08em]', statusBg(l.id))}>
              {l.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
