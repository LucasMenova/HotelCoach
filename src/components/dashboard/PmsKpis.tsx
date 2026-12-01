'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { BedDouble, LogIn, LogOut, Wallet, TrendingUp, ChevronRight } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { CountUp } from '@/components/fx/Motion'

type Kpis = {
  rooms: number
  inHouse: number
  arrivals: number
  departures: number
  outstanding: number
  adr7d: number
  revpar7d: number
  occupancyPct: number
}

function todayYmd(): string {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.toISOString().slice(0, 10)
}

function ymdDaysAgo(n: number): string {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - n)
  return d.toISOString().slice(0, 10)
}

function formatBRL(n: number): string {
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
}

export function PmsKpis() {
  const { currentProperty } = useProperty()
  const { loading: authLoading, currentUser } = useAuth()
  const { t } = useTheme()
  const [kpis, setKpis] = useState<Kpis | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const propertyId = currentProperty?.id

  useEffect(() => {
    // Wait for auth to settle — without a valid session the queries
    // below will return empty (RLS filters everything) and the user
    // sees "—" until a manual refresh rehydrates the session.
    if (authLoading || !currentUser) return
    if (!propertyId) return
    let cancelled = false

    async function load() {
      setLoading(true)
      setError(null)
      const today = todayYmd()
      const weekAgo = ymdDaysAgo(7)

      try {
        const [roomsRes, itemsRes, foliosRes, recentItemsRes] = await Promise.all([
          supabase.from('rooms').select('id', { count: 'exact', head: true }).eq('property_id', propertyId).eq('active', true),
          supabase.from('reservation_items').select('id, status, check_in_date, check_out_date').eq('property_id', propertyId),
          supabase.from('folios').select('balance').eq('property_id', propertyId).eq('status', 'open'),
          supabase.from('reservation_items').select('total_amount, nights').eq('property_id', propertyId).gte('check_in_date', weekAgo).lt('check_in_date', today).in('status', ['in_house', 'checked_out']),
        ])

        if (cancelled) return

        const rooms = roomsRes.count ?? 0

        const items = (itemsRes.data ?? []) as { status: string; check_in_date: string; check_out_date: string }[]
        const inHouse = items.filter(i => i.status === 'in_house' && i.check_in_date <= today && i.check_out_date > today).length
        const arrivals = items.filter(i => i.check_in_date === today && (i.status === 'assigned' || i.status === 'pending' || i.status === 'in_house')).length
        const departures = items.filter(i => i.check_out_date === today && (i.status === 'in_house' || i.status === 'checked_out')).length

        const folios = (foliosRes.data ?? []) as { balance: number | string }[]
        const outstanding = folios.reduce((s, f) => s + Number(f.balance ?? 0), 0)

        const recent = (recentItemsRes.data ?? []) as { total_amount: number | string; nights: number }[]
        const revenueSum = recent.reduce((s, r) => s + Number(r.total_amount ?? 0), 0)
        const roomNightsSold = recent.reduce((s, r) => s + Number(r.nights ?? 0), 0)
        const adr7d = roomNightsSold > 0 ? revenueSum / roomNightsSold : 0
        const availableRoomNights = rooms * 7
        const revpar7d = availableRoomNights > 0 ? revenueSum / availableRoomNights : 0
        const occupancyPct = rooms > 0 ? (inHouse / rooms) * 100 : 0

        setKpis({ rooms, inHouse, arrivals, departures, outstanding, adr7d, revpar7d, occupancyPct })
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'erro')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => { cancelled = true }
  }, [propertyId, authLoading, currentUser])

  const occColor = useMemo<'default' | 'green' | 'yellow' | 'red'>(() => {
    if (!kpis) return 'default'
    if (kpis.occupancyPct >= 80) return 'green'
    if (kpis.occupancyPct >= 50) return 'yellow'
    return 'red'
  }, [kpis])

  if (error) {
    return (
      <section>
        <KpiHeader title={t('manager.pmsToday')} linkLabel={t('manager.pmsSeeReservations')} />
        <div role="alert" className="card-luxury p-5 flex items-start gap-3">
          <span aria-hidden className="mt-1 h-2 w-2 shrink-0 rounded-full bg-mh-alert-critical" />
          <div className="min-w-0">
            <p className="text-sm text-ink-700">Não foi possível carregar os indicadores. Tente de novo em um momento.</p>
            <p className="mono-label mt-1.5 truncate">código · {error}</p>
          </div>
        </div>
      </section>
    )
  }

  const ready = !loading && !!kpis
  const pct = (n: number) => `${Math.round(n)}%`
  const brl = (n: number) => formatBRL(n)
  const int = (n: number) => String(Math.round(n))

  return (
    <section>
      <KpiHeader title={t('manager.pmsToday')} linkLabel={t('manager.pmsSeeReservations')} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          icon={<BedDouble size={18} strokeWidth={1.5} />}
          label={t('manager.kpiOccupancy')}
          value={ready ? kpis.occupancyPct : null}
          format={pct}
          sublabel={ready ? `${kpis.inHouse}/${kpis.rooms} ${t('manager.kpiRooms')}` : ''}
          color={occColor}
          href="/manager/rooms"
        />
        <KpiCard
          icon={<LogIn size={18} strokeWidth={1.5} />}
          label={t('manager.kpiArrivals')}
          value={ready ? kpis.arrivals : null}
          format={int}
          sublabel={t('manager.kpiToday')}
          color={kpis && kpis.arrivals > 0 ? 'yellow' : 'default'}
          href="/manager/reservations"
        />
        <KpiCard
          icon={<LogOut size={18} strokeWidth={1.5} />}
          label={t('manager.kpiDepartures')}
          value={ready ? kpis.departures : null}
          format={int}
          sublabel={t('manager.kpiToday')}
          color={kpis && kpis.departures > 0 ? 'yellow' : 'default'}
          href="/manager/reservations"
        />
        <KpiCard
          icon={<Wallet size={18} strokeWidth={1.5} />}
          label={t('manager.kpiOutstanding')}
          value={ready ? kpis.outstanding : null}
          format={brl}
          sublabel={t('manager.kpiOpenFolios')}
          color={kpis && kpis.outstanding > 0 ? 'yellow' : 'green'}
          href="/manager/reservations"
        />
        <KpiCard
          icon={<TrendingUp size={18} strokeWidth={1.5} />}
          label={t('manager.kpiAdr')}
          value={ready ? kpis.adr7d : null}
          format={brl}
          sublabel={t('manager.kpiLast7Days')}
          color="default"
        />
        <KpiCard
          icon={<TrendingUp size={18} strokeWidth={1.5} />}
          label={t('manager.kpiRevpar')}
          value={ready ? kpis.revpar7d : null}
          format={brl}
          sublabel={t('manager.kpiLast7Days')}
          color="default"
        />
      </div>
    </section>
  )
}

function KpiHeader({ title, linkLabel }: { title: string; linkLabel: string }) {
  return (
    <div className="flex items-end justify-between gap-3 mb-3">
      <div>
        <p className="kicker mb-1">PMS</p>
        <h2 className="font-display text-[22px] leading-tight tracking-[-0.02em] text-ink-700">{title}</h2>
      </div>
      <Link
        href="/manager/reservations"
        className="group inline-flex items-center gap-1 text-xs text-sage-600 hover:text-sage-500 transition-colors duration-mh-fast ease-mh"
      >
        {linkLabel}
        <ChevronRight size={12} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
      </Link>
    </div>
  )
}

function KpiCard({
  icon, label, value, format, sublabel, color = 'default', href,
}: {
  icon: React.ReactNode
  label: string
  /** null = carregando (skeleton) */
  value: number | null
  format: (n: number) => string
  sublabel?: string
  color?: 'default' | 'green' | 'yellow' | 'red'
  href?: string
}) {
  const valueColor =
    color === 'green' ? 'text-sage-600' :
    color === 'yellow' ? 'text-status-attention' :
    color === 'red' ? 'text-status-alert' :
    'text-ink-700'

  const content = (
    <>
      <span className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-full bg-bone-100 text-ink-400">
        {icon}
      </span>
      {value === null ? (
        <span aria-hidden className="skeleton-shimmer block h-7 w-20 rounded-full bg-bone-100" />
      ) : (
        <p className={cn('font-display text-[28px] leading-none tracking-[-0.02em] tabular-nums', valueColor)}>
          <CountUp value={value} format={format} />
        </p>
      )}
      <p className="text-xs text-ink-500 mt-2 font-medium">{label}</p>
      {sublabel ? <p className="mono-label mt-1 !text-[10.5px]">{sublabel}</p> : null}
    </>
  )

  if (href) {
    return (
      <Link href={href} className="card-luxury p-4 block hover:border-sage-300/60">
        {content}
      </Link>
    )
  }
  return <div className="card-luxury p-4">{content}</div>
}
