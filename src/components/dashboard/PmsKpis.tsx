'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { BedDouble, LogIn, LogOut, Wallet, TrendingUp } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'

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
        <h2 className="font-display text-lg text-ink-600 mb-3">{t('manager.pmsToday')}</h2>
        <div className="card-luxury p-4 text-sm text-status-alert">{error}</div>
      </section>
    )
  }

  const occLabel = loading || !kpis ? '—' : `${kpis.occupancyPct.toFixed(0)}%`
  const occSub = loading || !kpis ? '' : `${kpis.inHouse}/${kpis.rooms} ${t('manager.kpiRooms')}`
  const adrLabel = loading || !kpis ? '—' : formatBRL(kpis.adr7d)
  const revparLabel = loading || !kpis ? '—' : formatBRL(kpis.revpar7d)
  const arrivalsLabel = loading || !kpis ? '—' : String(kpis.arrivals)
  const departuresLabel = loading || !kpis ? '—' : String(kpis.departures)
  const outstandingLabel = loading || !kpis ? '—' : formatBRL(kpis.outstanding)

  return (
    <section>
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-display text-lg text-ink-600">{t('manager.pmsToday')}</h2>
        <Link href="/manager/reservations" className="text-xs text-sage-500 hover:text-sage-600">
          {t('manager.pmsSeeReservations')}
        </Link>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          icon={<BedDouble size={20} strokeWidth={1.5} />}
          label={t('manager.kpiOccupancy')}
          value={occLabel}
          sublabel={occSub}
          color={occColor}
          href="/manager/rooms"
        />
        <KpiCard
          icon={<LogIn size={20} strokeWidth={1.5} />}
          label={t('manager.kpiArrivals')}
          value={arrivalsLabel}
          sublabel={t('manager.kpiToday')}
          color={kpis && kpis.arrivals > 0 ? 'yellow' : 'default'}
          href="/manager/reservations"
        />
        <KpiCard
          icon={<LogOut size={20} strokeWidth={1.5} />}
          label={t('manager.kpiDepartures')}
          value={departuresLabel}
          sublabel={t('manager.kpiToday')}
          color={kpis && kpis.departures > 0 ? 'yellow' : 'default'}
          href="/manager/reservations"
        />
        <KpiCard
          icon={<Wallet size={20} strokeWidth={1.5} />}
          label={t('manager.kpiOutstanding')}
          value={outstandingLabel}
          sublabel={t('manager.kpiOpenFolios')}
          color={kpis && kpis.outstanding > 0 ? 'yellow' : 'green'}
          href="/manager/reservations"
        />
        <KpiCard
          icon={<TrendingUp size={20} strokeWidth={1.5} />}
          label={t('manager.kpiAdr')}
          value={adrLabel}
          sublabel={t('manager.kpiLast7Days')}
          color="default"
        />
        <KpiCard
          icon={<TrendingUp size={20} strokeWidth={1.5} />}
          label={t('manager.kpiRevpar')}
          value={revparLabel}
          sublabel={t('manager.kpiLast7Days')}
          color="default"
        />
      </div>
    </section>
  )
}

function KpiCard({
  icon, label, value, sublabel, color = 'default', href,
}: {
  icon: React.ReactNode
  label: string
  value: string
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
      <span className="text-ink-400 mb-2 block">{icon}</span>
      <p className={cn('font-display text-2xl font-medium', valueColor)}>{value}</p>
      <p className="text-xs text-ink-500 mt-0.5 font-medium">{label}</p>
      {sublabel && <p className="text-xs text-ink-400 mt-0.5">{sublabel}</p>}
    </>
  )

  if (href) {
    return (
      <Link href={href} className="card-luxury p-4 hover:shadow-luxury-md transition-shadow">
        {content}
      </Link>
    )
  }
  return <div className="card-luxury p-4">{content}</div>
}
