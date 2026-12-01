'use client'

/**
 * /owner/schedule — agenda do dono nos próximos 14 dias.
 *
 * O link já existia no menu do dono e a rota não (404). RPC owner_agenda:
 * ocupação prevista, chegadas/saídas e turnos por dia + eventos MICE,
 * grupos, hóspedes VIP/habitués, preventivas, vencimento de documentos e
 * faturas a receber.
 */
import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import { CalendarDays, Users, Star, Wrench, FileWarning, Receipt, PartyPopper, ChevronRight } from 'lucide-react'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Day = { day: string; arrivals: number; departures: number; occupied: number; shifts: number }
type Item = { kind: 'event' | 'group' | 'vip' | 'preventive' | 'document' | 'city_ledger'; date: string; title: string; meta: string; href: string }
type Agenda = { ok: boolean; from: string; to: string; total_rooms: number; days: Day[]; items: Item[] }

const KIND: Record<Item['kind'], { icon: React.ReactNode; label: string }> = {
  event: { icon: <PartyPopper size={14} strokeWidth={1.5} />, label: 'Evento' },
  group: { icon: <Users size={14} strokeWidth={1.5} />, label: 'Grupo' },
  vip: { icon: <Star size={14} strokeWidth={1.5} />, label: 'Hóspede' },
  preventive: { icon: <Wrench size={14} strokeWidth={1.5} />, label: 'Preventiva' },
  document: { icon: <FileWarning size={14} strokeWidth={1.5} />, label: 'Documento' },
  city_ledger: { icon: <Receipt size={14} strokeWidth={1.5} />, label: 'Fatura' },
}

function dayLabel(ymd: string, opts: Intl.DateTimeFormatOptions): string {
  return new Date(ymd.slice(0, 10) + 'T12:00:00').toLocaleDateString(getBcpLocaleNow(), opts)
}

export default function OwnerSchedulePage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Agenda | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('owner_agenda', { p_property_id: propertyId, p_days: 14 })
      if (!error && (r as Agenda | null)?.ok) setData(r as Agenda)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const byDay = useMemo(() => {
    const m = new Map<string, Item[]>()
    for (const it of data?.items ?? []) {
      const key = it.date < (data?.from ?? '') ? (data?.from ?? it.date) : it.date
      m.set(key, [...(m.get(key) ?? []), it])
    }
    return m
  }, [data])

  const overdue = (data?.items ?? []).filter(i => i.date < (data?.from ?? ''))

  return (
    <div className="page-enter">
      <Header title={tt('nav.ownerSchedule', 'Agenda')} />
      <div className="mx-auto max-w-[1100px] px-6 md:px-10 py-8 md:py-10 space-y-6">
        <Reveal>
          <p className="kicker mb-2">{tt('ownerAgenda.kicker', 'Próximos 14 dias')}</p>
          <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
            {tt('nav.ownerSchedule', 'Agenda')}
          </h1>
          <p className="mono-label mt-2.5">{(data?.items.length ?? 0)} {tt('ownerAgenda.items', 'compromissos')} · {data?.total_rooms ?? 0} {tt('ownerAgenda.rooms', 'quartos')}</p>
        </Reveal>

        {overdue.length > 0 && (
          <div className="rounded-[14px] border border-status-attention-border bg-status-attention-soft px-4 py-3 text-[13px] text-status-attention-text">
            {overdue.length} {tt('ownerAgenda.overdue', 'pendências vencidas')}: {overdue.slice(0, 3).map(o => o.title).join(' · ')}
          </div>
        )}

        {loading && !data ? (
          <div className="space-y-2" aria-busy="true">{[0, 1, 2, 3, 4].map(i => <div key={i} className="h-16 rounded-[14px] skeleton-shimmer" />)}</div>
        ) : !data || data.days.length === 0 ? (
          <div className="card-luxury"><EmptyState icon={<CalendarDays size={26} strokeWidth={1.5} />} title={tt('ownerAgenda.empty', 'Nada requer você.')} /></div>
        ) : (
          <ol className="space-y-2">
            {data.days.map(d => {
              const items = byDay.get(d.day) ?? []
              const occ = data.total_rooms > 0 ? Math.round((d.occupied / data.total_rooms) * 100) : 0
              return (
                <li key={d.day} className={cn('card-luxury p-4 grid gap-3 md:grid-cols-[150px_1fr]', items.length === 0 && 'opacity-80')}>
                  <div>
                    <p className="font-display text-[18px] text-ink-700 capitalize">{dayLabel(d.day, { weekday: 'short', day: '2-digit', month: 'short' })}</p>
                    <p className="mono-label mt-1">{occ}% · {d.arrivals}↓ {d.departures}↑ · {d.shifts} {tt('ownerAgenda.shifts', 'turnos')}</p>
                    <div className="mt-2 h-1 rounded-full bg-bone-100 overflow-hidden">
                      <div className="h-full bg-sage-500 rounded-full" style={{ width: `${Math.min(100, occ)}%` }} />
                    </div>
                  </div>
                  {items.length === 0 ? (
                    <p className="text-sm text-ink-300 self-center">{tt('ownerAgenda.quiet', 'Sem compromissos.')}</p>
                  ) : (
                    <ul className="divide-y divide-cc-border">
                      {items.map((it, i) => (
                        <li key={`${it.kind}-${i}`}>
                          <Link href={it.href} className="py-2 flex items-center gap-3 group">
                            <span className="text-ink-400">{KIND[it.kind].icon}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm text-ink-700 truncate">{it.title}</span>
                              <span className="block mono-label truncate">{KIND[it.kind].label} · {it.meta}</span>
                            </span>
                            <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </div>
  )
}
