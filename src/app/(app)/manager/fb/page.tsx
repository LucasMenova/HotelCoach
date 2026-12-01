'use client'

/**
 * F&B Hub — lista outlets (restaurante, bar) com KPIs.
 *
 * Sprint 28: estrutura POS F&B parte 1.
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import {
  UtensilsCrossed, Wine, Coffee, ChevronRight, Wallet,
  ClipboardList, Activity, BedDouble,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Outlet = {
  id: string
  name: string
  kind: 'restaurant' | 'bar' | 'room_service' | 'breakfast' | 'pool_bar' | 'cafe'
  description: string | null
  opens_at: string | null
  closes_at: string | null
  service_charge_pct: number
  tables_total: number
  tables_occupied: number
  open_orders: number
  revenue_today: number
}

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

function fmtTime(t: string | null): string {
  if (!t) return '—'
  return t.slice(0, 5) // HH:MM
}

function outletIcon(kind: Outlet['kind'], size = 18) {
  if (kind === 'bar' || kind === 'pool_bar') return <Wine size={size} strokeWidth={1.5} />
  if (kind === 'cafe' || kind === 'breakfast') return <Coffee size={size} strokeWidth={1.5} />
  return <UtensilsCrossed size={size} strokeWidth={1.5} />
}

export default function FBHubPage() {
  const { t, tt } = useTheme()
  const { currentUser, loading: authLoading } = useAuth()
  const [loading, setLoading] = useState(true)
  const [outlets, setOutlets] = useState<Outlet[]>([])

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    setLoading(true)
    const { data, error } = await supabase.rpc('fb_list_outlets')
    if (!error && data) {
      const r = data as { ok: boolean; outlets: Outlet[] }
      setOutlets(r?.outlets ?? [])
    }
    setLoading(false)
  }, [authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  const totals = outlets.reduce(
    (acc, o) => ({
      tables: acc.tables + o.tables_total,
      occupied: acc.occupied + o.tables_occupied,
      orders: acc.orders + o.open_orders,
      revenue: acc.revenue + Number(o.revenue_today || 0),
    }),
    { tables: 0, occupied: 0, orders: 0, revenue: 0 }
  )

  return (
    <div className="page-enter">
      <Header title={tt('nav.fb', 'F&B')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal>
          <p className="kicker">Serviços · alimentos & bebidas</p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2">
            Restaurante &amp; Bar
          </h1>
          <p className="text-sm text-ink-400 mt-2">
            {outlets.length === 0 && !loading
              ? 'Nenhum ponto de venda configurado.'
              : <>
                  <span className="font-mono tabular-nums">{outlets.length}</span> {outlets.length === 1 ? 'ponto de venda' : 'pontos de venda'}
                  {' · '}<span className="font-mono tabular-nums">{totals.occupied}/{totals.tables}</span> mesas ocupadas
                  {' · '}<span className="font-mono tabular-nums">{totals.orders}</span> comandas abertas
                </>}
          </p>
        </Reveal>

        {loading ? (
          <div className="space-y-4" aria-busy="true">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map(i => <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />)}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[0, 1].map(i => <div key={i} className="h-48 rounded-[20px] skeleton-shimmer" />)}
            </div>
            <p className="mono-label text-center">{t('common.loading')}</p>
          </div>
        ) : outlets.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<UtensilsCrossed size={28} strokeWidth={1.5} />}
              title="Nenhum ponto de venda."
              description="Restaurante, bar e room service configurados aparecem aqui."
            />
          </div>
        ) : (
          <>
            {/* KPIs agregados */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <KPI icon={<UtensilsCrossed size={14} strokeWidth={1.5} />}
                label="Pontos de venda" value={outlets.length}
                hint={`${outlets.filter(o => o.kind === 'restaurant').length} restaurante · ${outlets.filter(o => o.kind === 'bar').length} bar`} />
              <KPI icon={<BedDouble size={14} strokeWidth={1.5} />}
                label="Mesas ocupadas" value={totals.occupied} suffix={`/${totals.tables}`}
                tone={totals.tables > 0 && totals.occupied / totals.tables >= 0.7 ? 'success' : undefined} />
              <KPI icon={<ClipboardList size={14} strokeWidth={1.5} />}
                label="Comandas abertas" value={totals.orders} />
              <KPI icon={<Wallet size={14} strokeWidth={1.5} />}
                label="Receita hoje" value={totals.revenue} format={fmtBRL} tone="success" />
            </div>

            {/* Cards dos outlets */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {outlets.map(o => {
                const occ = o.tables_total > 0 ? o.tables_occupied / o.tables_total : 0
                return (
                  <Link key={o.id} href={`/manager/fb/${o.id}`}
                    className="card-luxury p-5 md:p-6 group tap-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-400/60">
                    <div className="flex items-start justify-between mb-4">
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-11 rounded-full glass-subtle !rounded-full text-sage-700 flex items-center justify-center">
                          {outletIcon(o.kind, 20)}
                        </div>
                        <div>
                          <div className="font-display text-xl text-ink-700">{o.name}</div>
                          <div className="font-mono text-[11px] text-ink-400 tabular-nums mt-0.5">
                            {fmtTime(o.opens_at)} – {fmtTime(o.closes_at)} · serviço {o.service_charge_pct}%
                          </div>
                        </div>
                      </div>
                      <span className="flex h-8 w-8 items-center justify-center rounded-full text-ink-400 transition-[color,background-color,transform] duration-mh-base ease-mh group-hover:bg-sage-500/10 group-hover:text-ink-700 group-hover:translate-x-0.5">
                        <ChevronRight size={16} strokeWidth={1.5} />
                      </span>
                    </div>
                    {o.description && (
                      <p className="text-[13px] text-ink-500 mb-4 line-clamp-2">{o.description}</p>
                    )}
                    <div className="h-1 rounded-full bg-bone-200 overflow-hidden mb-4" aria-hidden>
                      <div className={cn('h-full rounded-full transition-[width] duration-mh-slow ease-mh', occ >= 0.7 ? 'bg-sage-500' : 'bg-sage-300')} style={{ width: `${occ * 100}%` }} />
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <Stat label="Mesas" value={`${o.tables_occupied}/${o.tables_total}`}
                        hot={occ >= 0.7} />
                      <Stat label="Comandas" value={o.open_orders} hot={o.open_orders > 0} />
                      <Stat label="Hoje" value={fmtBRL(Number(o.revenue_today || 0))} mono />
                    </div>
                  </Link>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function KPI({
  icon, label, value, format, suffix, hint, tone,
}: {
  icon: React.ReactNode; label: string; value: number; format?: (n: number) => string; suffix?: string; hint?: string;
  tone?: 'success' | 'attention' | 'alert'
}) {
  const cls = tone === 'success' ? 'text-sage-700' :
              tone === 'attention' ? 'text-clay-500' :
              tone === 'alert' ? 'text-status-alert-text' : 'text-ink-700'
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="flex items-center gap-1.5 kicker !text-[10px]">
        <span className="text-ink-400">{icon}</span><span>{label}</span>
      </div>
      <div className={cn('font-display text-[28px] md:text-[32px] leading-none mt-2.5 tabular-nums tracking-[-0.015em]', cls)}>
        <CountUp value={Number(value) || 0} format={format} />
        {suffix && <span className="text-ink-300 text-[18px]">{suffix}</span>}
      </div>
      {hint && <div className="font-mono text-[11px] text-ink-400 mt-2">{hint}</div>}
    </div>
  )
}

function Stat({ label, value, hot, mono }: { label: string; value: string | number; hot?: boolean; mono?: boolean }) {
  return (
    <div className="rounded-[14px] bg-bone-100 px-3 py-2.5">
      <div className="mono-label mb-1">{label}</div>
      <div className={cn(
        mono ? 'font-mono text-[14px] font-medium' : 'font-display text-xl',
        'tabular-nums truncate',
        hot ? 'text-sage-700' : 'text-ink-700',
      )}>{value}</div>
    </div>
  )
}
