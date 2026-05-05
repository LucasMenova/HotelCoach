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

function statusBg(eventStatus: string): string {
  return eventStatus === 'inquiry' ? 'bg-bone-200 text-ink-500' :
         eventStatus === 'proposal_sent' ? 'bg-clay-100 text-clay-700' :
         eventStatus === 'negotiating' ? 'bg-clay-200 text-clay-700' :
         eventStatus === 'confirmed' ? 'bg-sage-100 text-sage-700' :
         eventStatus === 'contract_signed' ? 'bg-sage-200 text-sage-800' :
         eventStatus === 'executed' ? 'bg-sage-300 text-sage-800' :
         'bg-bone-100 text-ink-400'
}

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

  function shift(months: number) {
    const d = new Date(anchor); d.setMonth(d.getMonth() + months); setAnchor(d)
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('events.calendar', 'Disponibilidade salões')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href="/manager/events"
          className="inline-flex items-center gap-1.5 text-xs text-ink-400 hover:text-ink-700">
          <ArrowLeft size={12} strokeWidth={1.5} /> Eventos
        </Link>

        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              {anchor.toLocaleDateString(getBcpLocaleNow(), { month: 'long', year: 'numeric' })}
            </h1>
            <p className="text-sm text-ink-400">{venues.length} salão(ões) · grid mensal</p>
          </div>
          <div className="flex gap-1">
            <button onClick={() => shift(-1)}
              className="p-2 rounded-full hover:bg-bone-100 text-ink-500"><ChevronLeft size={18} strokeWidth={1.5} /></button>
            <button onClick={() => setAnchor(() => { const d = new Date(); d.setDate(1); return d })}
              className="px-3 py-1.5 text-xs rounded-full hover:bg-bone-100 text-ink-500">Hoje</button>
            <button onClick={() => shift(1)}
              className="p-2 rounded-full hover:bg-bone-100 text-ink-500"><ChevronRight size={18} strokeWidth={1.5} /></button>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : venues.length === 0 ? (
          <div className="card-luxury p-10 text-center text-sm text-ink-400">Nenhum salão configurado.</div>
        ) : (
          <div className="card-luxury overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-bone-50">
                  <th className="text-left px-3 py-2 sticky left-0 bg-bone-50 z-10 border-r border-bone-200 min-w-[160px]">
                    Salão
                  </th>
                  {days.map(d => (
                    <th key={d.toISOString()}
                      className={cn('px-1 py-2 text-center min-w-[34px] border-l border-bone-100',
                        [0, 6].includes(d.getDay()) && 'bg-bone-100')}>
                      <div className="text-ink-400 font-mono">{d.getDate()}</div>
                      <div className="text-[9px] text-ink-400 uppercase">
                        {d.toLocaleDateString(getBcpLocaleNow(), { weekday: 'short' }).slice(0, 3)}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {venues.map(v => (
                  <tr key={v.venue_id} className="border-t border-bone-100">
                    <td className="px-3 py-2 sticky left-0 bg-bone-50 z-10 border-r border-bone-200">
                      <div className="font-medium text-ink-700">{v.venue_name}</div>
                      <div className="text-[10px] text-ink-400">até {v.capacity_max} pax</div>
                    </td>
                    {days.map(d => {
                      const dy = ymd(d)
                      const b = v.bookings.find(b => b.date === dy)
                      return (
                        <td key={d.toISOString()} className="border-l border-bone-100 p-0.5 align-top">
                          {b ? (
                            <Link href={`/manager/events/${b.event_id}`}
                              className={cn('block px-1 py-1 rounded text-[9px] leading-tight truncate',
                                statusBg(b.event_status))}
                              title={`${b.event_name} · ${b.pax} pax`}>
                              {b.event_name}
                            </Link>
                          ) : null}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Legenda */}
        <div className="flex flex-wrap items-center gap-3 text-[10px] text-ink-400 uppercase tracking-wider">
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-bone-200" /> Avaliação</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-clay-100" /> Proposta</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-sage-100" /> Confirmado</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-sage-200" /> Contrato</span>
        </div>
      </div>
    </div>
  )
}
