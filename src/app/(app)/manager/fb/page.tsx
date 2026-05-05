'use client'

/**
 * F&B Hub — lista outlets (restaurante, bar) com KPIs.
 *
 * Sprint 28: estrutura POS F&B parte 1.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  UtensilsCrossed, Wine, Coffee, ChevronRight, Wallet,
  ClipboardList, Activity, BedDouble,
} from 'lucide-react'
import Header from '@/components/layout/Header'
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
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.fb', 'F&B')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
            Restaurante &amp; Bar
          </h1>
          <p className="text-sm text-ink-400">
            {outlets.length === 0 && !loading
              ? 'Nenhum outlet configurado para esta propriedade.'
              : `${outlets.length} ${outlets.length === 1 ? 'ponto de venda' : 'pontos de venda'} · ${totals.occupied}/${totals.tables} mesas ocupadas · ${totals.orders} comandas abertas`}
          </p>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : outlets.length === 0 ? (
          <div className="card-luxury p-10 text-center text-sm text-ink-400">
            Nenhum outlet configurado.
          </div>
        ) : (
          <>
            {/* KPIs agregados */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <KPI icon={<UtensilsCrossed size={14} strokeWidth={1.5} />}
                label="Outlets" value={outlets.length}
                hint={`${outlets.filter(o => o.kind === 'restaurant').length} restaurante · ${outlets.filter(o => o.kind === 'bar').length} bar`} />
              <KPI icon={<BedDouble size={14} strokeWidth={1.5} />}
                label="Mesas ocupadas" value={`${totals.occupied}/${totals.tables}`}
                tone={totals.tables > 0 && totals.occupied / totals.tables >= 0.7 ? 'success' : undefined} />
              <KPI icon={<ClipboardList size={14} strokeWidth={1.5} />}
                label="Comandas abertas" value={totals.orders} />
              <KPI icon={<Wallet size={14} strokeWidth={1.5} />}
                label="Receita hoje" value={fmtBRL(totals.revenue)} tone="success" />
            </div>

            {/* Cards dos outlets */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {outlets.map(o => (
                <Link key={o.id} href={`/manager/fb/${o.id}`}
                  className="card-luxury p-5 hover:bg-bone-50/50 transition-colors group">
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-sage-50 text-sage-700 flex items-center justify-center">
                        {outletIcon(o.kind, 20)}
                      </div>
                      <div>
                        <div className="font-display text-lg text-ink-700">{o.name}</div>
                        <div className="text-[11px] text-ink-400">
                          {fmtTime(o.opens_at)} – {fmtTime(o.closes_at)} · gorjeta {o.service_charge_pct}%
                        </div>
                      </div>
                    </div>
                    <ChevronRight size={18} strokeWidth={1.5}
                      className="text-ink-400 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  {o.description && (
                    <p className="text-xs text-ink-500 mb-3">{o.description}</p>
                  )}
                  <div className="grid grid-cols-3 gap-3 pt-3 border-t border-bone-200">
                    <Stat label="Mesas" value={`${o.tables_occupied}/${o.tables_total}`}
                      hot={o.tables_total > 0 && o.tables_occupied / o.tables_total >= 0.7} />
                    <Stat label="Comandas" value={o.open_orders} hot={o.open_orders > 0} />
                    <Stat label="Hoje" value={fmtBRL(Number(o.revenue_today || 0))} />
                  </div>
                </Link>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function KPI({
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode; label: string; value: number | string; hint?: string;
  tone?: 'success' | 'attention' | 'alert'
}) {
  const cls = tone === 'success' ? 'text-sage-700' :
              tone === 'attention' ? 'text-clay-500' :
              tone === 'alert' ? 'text-clay-700' : 'text-ink-700'
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-400">
        {icon}<span>{label}</span>
      </div>
      <div className={cn('font-display text-3xl mt-1', cls)}>{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
    </div>
  )
}

function Stat({ label, value, hot }: { label: string; value: string | number; hot?: boolean }) {
  return (
    <div>
      <div className="text-[10px] text-ink-400 uppercase tracking-wider mb-0.5">{label}</div>
      <div className={cn('font-display text-xl', hot ? 'text-sage-700' : 'text-ink-700')}>{value}</div>
    </div>
  )
}
