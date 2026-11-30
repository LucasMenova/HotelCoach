'use client'

/**
 * Network Dashboard — multi-property roll-up.
 *
 * Agrega TODAS as propriedades onde o user logado tem membership.
 * Usado quando o gerente é manager em N hotéis (rede pequena/média).
 *
 * Backend: network_dashboard + network_compare (migration 086).
 */

import { useCallback, useEffect, useState } from 'react'
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'
import {
  Building2, BedDouble, TrendingUp, Wallet, Users, MapPin,
  Star, ChevronRight, Activity, Calendar,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { GlassTooltip, useGlassChart } from '@/app/(app)/manager/reports/_components/chart-kit'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Dashboard = {
  ok: boolean
  total_properties: number
  active_properties: number
  total_rooms: number
  in_house_now: number
  reservations_30d: number
  revenue_30d: number
  revenue_ytd: number
  avg_adr: number
  avg_occupancy_pct: number
}

type PropertyRow = {
  id: string
  name: string
  location: string
  stars: number
  total_rooms: number
  in_house: number
  revenue_30d: number
  revenue_ytd: number
  reservations_30d: number
  adr_30d: number
  occupancy_pct: number
  revpar: number
}

function formatBRL(v: number): string {
  return v.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function formatBRLshort(v: number): string {
  if (Math.abs(v) >= 1000000) return `R$ ${(v / 1000000).toFixed(1)}M`
  if (Math.abs(v) >= 1000)    return `R$ ${(v / 1000).toFixed(1)}k`
  return formatBRL(v)
}

export default function NetworkPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()

  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [properties, setProperties] = useState<PropertyRow[]>([])

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    setLoading(true)
    const [dRes, cRes] = await Promise.all([
      supabase.rpc('network_dashboard'),
      supabase.rpc('network_compare'),
    ])
    if (!dRes.error) setDashboard(dRes.data as Dashboard)
    if (!cRes.error) {
      const r = cRes.data as { ok: boolean; properties: PropertyRow[] } | null
      setProperties(r?.properties ?? [])
    }
    setLoading(false)
  }, [authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  const isSinglProperty = dashboard && dashboard.total_properties <= 1

  const chart = useGlassChart()
  const { c } = chart

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.network', 'Rede de hotéis')} />
      <div className="mx-auto max-w-[1440px] px-5 md:px-10 lg:px-16 py-8 md:py-10 space-y-7">
        <Reveal>
          <header className="max-w-2xl">
            <p className="kicker mb-3">Receita · rede</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">
              Rede de hotéis
            </h1>
            <p className="mt-2 text-sm text-ink-400">
              Visão consolidada das propriedades onde você é gerente.
            </p>
            {dashboard && (
              <p className="mono-label mt-3">
                {dashboard.total_properties} {dashboard.total_properties === 1 ? 'propriedade' : 'propriedades'}
                {' · '}{dashboard.total_rooms} quartos
                {' · '}{dashboard.in_house_now} {dashboard.in_house_now === 1 ? 'hóspede' : 'hóspedes'} em casa
              </p>
            )}
          </header>
        </Reveal>

        {loading ? (
          <div className="space-y-5" aria-busy="true" aria-live="polite">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map(i => (
                <div key={i} className="h-28 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
              ))}
            </div>
            <div className="h-72 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            <span className="sr-only">Carregando rede</span>
          </div>
        ) : !dashboard ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Building2 size={24} strokeWidth={1.5} />}
              title="Sem dados da rede."
              description="Não foi possível consolidar as propriedades. Tente de novo em um momento."
              meta="rede · sem resposta"
            />
          </div>
        ) : (
          <>
            {isSinglProperty && (
              <div className="glass-subtle rounded-[16px] px-4 py-3 flex items-start gap-2.5 text-xs text-ink-500">
                <Building2 size={14} strokeWidth={1.5} className="text-clay-500 shrink-0 mt-0.5" />
                <span>
                  Você gerencia 1 propriedade. Esta visão ganha força a partir de 2: indicadores cruzados e comparação direta.
                </span>
              </div>
            )}

            {/* KPIs agregados */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <KPI icon={<Building2 size={15} strokeWidth={1.5} />}
                label="Propriedades"
                value={dashboard.total_properties}
                hint={`${dashboard.active_properties} ativas`} />
              <KPI icon={<BedDouble size={15} strokeWidth={1.5} />}
                label="Quartos na rede"
                value={dashboard.total_rooms}
                hint={`${dashboard.in_house_now} ocupados agora`} />
              <KPI icon={<Activity size={15} strokeWidth={1.5} />}
                label="Ocupação 30d"
                value={dashboard.avg_occupancy_pct}
                format={n => `${Math.round(n)}%`}
                tone={dashboard.avg_occupancy_pct >= 60 ? 'success' :
                      dashboard.avg_occupancy_pct >= 40 ? 'attention' : 'alert'} />
              <KPI icon={<TrendingUp size={15} strokeWidth={1.5} />}
                label="ADR médio"
                value={dashboard.avg_adr}
                format={formatBRLshort}
                hint="média 30 dias" />
            </div>

            {/* Receita agregada */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <KPI icon={<Wallet size={15} strokeWidth={1.5} />}
                label="Receita 30 dias"
                value={dashboard.revenue_30d}
                format={formatBRLshort}
                tone="success"
                emphasis />
              <KPI icon={<Calendar size={15} strokeWidth={1.5} />}
                label="Receita no ano"
                value={dashboard.revenue_ytd}
                format={formatBRLshort}
                hint="acumulado" />
              <KPI icon={<Users size={15} strokeWidth={1.5} />}
                label="Reservas 30 dias"
                value={dashboard.reservations_30d}
                hint="todas as propriedades" />
            </div>

            {/* Receita por hotel */}
            {properties.length > 1 && (
              <Reveal delay={0.1}>
                <div className="card-luxury p-5 md:p-6">
                  <div className="flex items-start justify-between gap-4 mb-5">
                    <div>
                      <p className="kicker mb-1.5">Comparativo</p>
                      <h2 className="font-display text-xl text-ink-700">Receita por hotel</h2>
                    </div>
                    <span className="mono-label shrink-0">30 dias</span>
                  </div>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={properties} layout="vertical" margin={{ top: 0, right: 12, left: 8, bottom: 0 }}>
                        <defs>
                          <linearGradient id="mh-net-rev" x1="0" y1="0" x2="1" y2="0">
                            <stop offset="0%" stopColor={c.verdigris} stopOpacity={0.7} />
                            <stop offset="100%" stopColor={c.verdigris} stopOpacity={1} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid {...chart.gridVertical} />
                        <XAxis type="number" {...chart.axis}
                          tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                        <YAxis type="category" dataKey="name" {...chart.axis} width={140} />
                        <Tooltip
                          content={<GlassTooltip />}
                          cursor={chart.barCursor}
                          formatter={(v: number) => [formatBRL(v), 'Receita 30d']} />
                        <Bar dataKey="revenue_30d" radius={[0, 4, 4, 0]} maxBarSize={24}>
                          {properties.map(p => (
                            <Cell key={p.id} fill={currentProperty?.id === p.id ? c.ember : 'url(#mh-net-rev)'} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </Reveal>
            )}

            {/* Tabela comparativa */}
            <Reveal delay={0.15}>
              <section>
                <div className="flex items-center gap-3 mb-3">
                  <h2 className="kicker">Comparativo por hotel</h2>
                  <div className="flex-1 cc-rule" />
                  <span className="mono-label">{properties.length}</span>
                </div>
                {properties.length === 0 ? (
                  <div className="card-luxury">
                    <EmptyState title="Nenhuma propriedade listada." meta="rede · 0" className="py-10" />
                  </div>
                ) : (
                  <div className="card-luxury overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-bone-200">
                          <th className={cn(TH, 'text-left px-4')}>Hotel</th>
                          <th className={cn(TH, 'text-center')}>Quartos</th>
                          <th className={cn(TH, 'text-center')}>Em casa</th>
                          <th className={cn(TH, 'text-right')}>Ocupação</th>
                          <th className={cn(TH, 'text-right')}>ADR</th>
                          <th className={cn(TH, 'text-right')}>RevPAR</th>
                          <th className={cn(TH, 'text-right')}>Receita 30d</th>
                          <th className={cn(TH, 'text-right')}>Receita ano</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-bone-200">
                        {properties.map(p => {
                          const isCurrent = currentProperty?.id === p.id
                          return (
                            <tr key={p.id} className={cn(isCurrent && 'bg-sage-500/[0.05]')}>
                              <td className="px-4 py-3">
                                <div className="font-medium text-ink-700 inline-flex items-center gap-1.5">
                                  {p.name}
                                  {isCurrent && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-sage-50 text-sage-700 border border-sage-200 font-mono uppercase tracking-[0.06em]">
                                      atual
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-ink-400 inline-flex items-center gap-1 mt-0.5">
                                  <MapPin size={10} strokeWidth={1.5} />
                                  {p.location}
                                  {p.stars > 0 && (
                                    <span className="ml-2 inline-flex items-center text-clay-400" aria-label={`${p.stars} estrelas`}>
                                      {Array.from({ length: p.stars }).map((_, i) => (
                                        <Star key={i} size={10} strokeWidth={1.5} fill="currentColor" />
                                      ))}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-3 text-center font-mono tabular-nums text-ink-700">{p.total_rooms}</td>
                              <td className="px-3 py-3 text-center">
                                <span className={cn(
                                  'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-mono text-xs tabular-nums',
                                  p.in_house > 0 ? 'bg-sage-50 text-sage-700 border border-sage-200' : 'text-ink-400'
                                )}>
                                  {p.in_house}
                                </span>
                              </td>
                              <td className="px-3 py-3 text-right">
                                <span className={cn('inline-flex items-center gap-1.5 font-mono tabular-nums',
                                  p.occupancy_pct >= 60 ? 'text-sage-700' :
                                  p.occupancy_pct >= 40 ? 'text-clay-600' :
                                  'text-status-alert-text'
                                )}>
                                  <span className={cn('h-1.5 w-1.5 rounded-full',
                                    p.occupancy_pct >= 60 ? 'bg-sage-500' :
                                    p.occupancy_pct >= 40 ? 'bg-clay-400' : 'bg-status-alert'
                                  )} aria-hidden />
                                  {p.occupancy_pct}%
                                </span>
                              </td>
                              <td className="px-3 py-3 text-right font-mono tabular-nums text-ink-700">{formatBRLshort(p.adr_30d)}</td>
                              <td className="px-3 py-3 text-right font-mono tabular-nums text-ink-700 font-medium">{formatBRLshort(p.revpar)}</td>
                              <td className="px-3 py-3 text-right font-mono tabular-nums text-ink-700 font-medium">{formatBRLshort(p.revenue_30d)}</td>
                              <td className="px-3 py-3 text-right font-mono tabular-nums text-ink-400">{formatBRLshort(p.revenue_ytd)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </Reveal>
          </>
        )}
      </div>
    </div>
  )
}

const TH = 'px-3 py-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400'

function KPI({
  icon, label, value, format, hint, tone, emphasis,
}: {
  icon: React.ReactNode
  label: string
  value: number
  format?: (n: number) => string
  hint?: string
  tone?: 'success' | 'attention' | 'alert'
  emphasis?: boolean
}) {
  const cls = tone === 'success' ? 'text-sage-600' :
              tone === 'attention' ? 'text-clay-500' :
              tone === 'alert' ? 'text-status-alert' :
              'text-ink-700'
  return (
    <div className={cn('card-luxury p-4 md:p-5', emphasis && 'liquid-edge')}>
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span className="text-ink-300 shrink-0">{icon}</span>
      </div>
      <div className={cn('mt-3 font-display text-[32px] leading-none tracking-[-0.02em] tabular-nums', cls)}>
        <CountUp value={value} format={format} />
      </div>
      {hint && <div className="mono-label mt-2.5 truncate">{hint}</div>}
    </div>
  )
}
