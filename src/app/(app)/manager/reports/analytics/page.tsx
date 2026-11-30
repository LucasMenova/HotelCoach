'use client'

/**
 * /manager/reports/analytics — Dashboard analítico (Sprint 4C)
 *
 * KPIs:
 *   - RevPAR (Revenue per Available Room)
 *   - ADR    (Average Daily Rate)
 *   - Ocupação % no período
 *
 * Gráficos:
 *   - Ocupação histórica mês-a-mês (line + bar)
 *   - Receita por canal (bar horizontal)
 *   - Cancelamentos / no-shows (donut)
 *
 * Tabelas:
 *   - Top hóspedes (com export CSV/PDF)
 *
 * Período padrão: últimos 30 dias. Botões de range rápido.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  TrendingUp, BedDouble, Percent, Download, FileText,
  Users, AlertCircle, ArrowLeft,
} from 'lucide-react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  AreaChart, Area, PieChart, Pie, Cell, Legend,
} from 'recharts'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { GlassTooltip, useGlassChart } from '../_components/chart-kit'
import { useAuth } from '@/contexts/AuthContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { exportCsv, exportPdf } from '@/lib/export'

import { cn, getBcpLocaleNow } from '@/lib/utils'

const fmtBRL = (n: number) =>
  n.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const fmtPct = (n: number) => `${n.toFixed(1)}%`
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

type RevparData = {
  revpar: number; adr: number; occupancy_pct: number
  total_revenue: number; room_nights_sold: number
  room_nights_available: number; period_days: number
}

type MonthRow = {
  month: string; month_label: string
  revenue: number; room_nights_sold: number
  occupancy_pct: number; adr: number; revpar: number
}

type GuestRow = {
  guest_id: string; full_name: string; email: string | null
  stays: number; nights: number; total_spent: number
}

type ChannelRow = {
  channel: string; reservations: number; revenue: number; pct: number
}

type CancelStats = {
  total: number; confirmed: number; checked_in: number; checked_out: number
  cancelled: number; no_show: number
  cancellation_rate_pct: number; no_show_rate_pct: number
}

const RANGES = [
  { id: '7d',   label: '7 dias' },
  { id: '30d',  label: '30 dias' },
  { id: '90d',  label: '90 dias' },
  { id: 'mtd',  label: 'Mês' },
  { id: 'ytd',  label: 'Ano' },
]

const MEAL_PLAN_LABEL: Record<string, string> = {
  ep: 'Só hospedagem (EP)', cp: 'Café da manhã (CP)', map: 'Meia pensão (MAP)',
  ap: 'Pensão completa (AP)', ai: 'All inclusive', unknown: 'Sem tarifa',
}

function getDateRange(rangeId: string): { start: string; end: string } {
  const today = new Date(); today.setHours(0,0,0,0)
  const end = new Date(today)
  const start = new Date(today)
  switch (rangeId) {
    case '7d':  start.setDate(today.getDate() - 6); break
    case '30d': start.setDate(today.getDate() - 29); break
    case '90d': start.setDate(today.getDate() - 89); break
    case 'mtd': start.setDate(1); break
    case 'ytd': start.setMonth(0, 1); break
  }
  return { start: ymd(start), end: ymd(end) }
}

export default function AnalyticsPage() {
  const { currentUser, loading: authLoading } = useAuth()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [range, setRange] = useState('30d')
  const [loading, setLoading] = useState(true)
  const [revpar, setRevpar] = useState<RevparData | null>(null)
  const [history, setHistory] = useState<MonthRow[]>([])
  const [guests, setGuests] = useState<GuestRow[]>([])
  const [channels, setChannels] = useState<ChannelRow[]>([])
  const [cancels, setCancels] = useState<CancelStats | null>(null)
  const [mealPlans, setMealPlans] = useState<Array<{ meal_plan: string; count: number; revenue: number }>>([])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
    const { start, end } = getDateRange(range)
    const year = new Date().getFullYear()

    const [a, b, c, d, e, f] = await Promise.all([
      supabase.rpc('analytics_revpar_adr', { p_property_id: propertyId, p_start_date: start, p_end_date: end }),
      supabase.rpc('analytics_occupancy_history', { p_property_id: propertyId, p_year: year }),
      supabase.rpc('analytics_top_guests', { p_property_id: propertyId, p_limit: 10, p_order_by: 'spend' }),
      supabase.rpc('analytics_revenue_by_channel', { p_property_id: propertyId, p_start_date: start, p_end_date: end }),
      supabase.rpc('analytics_cancellations', { p_property_id: propertyId, p_start_date: start, p_end_date: end }),
      supabase.rpc('analytics_meal_plan_breakdown', { p_property_id: propertyId, p_date_from: start, p_date_to: end }),
    ])

    if (a.data?.ok) setRevpar(a.data)
    if (b.data?.ok) setHistory(b.data.months ?? [])
    if (c.data?.ok) setGuests(c.data.guests ?? [])
    if (d.data?.ok) setChannels(d.data.channels ?? [])
    if (e.data?.ok) setCancels(e.data)
    setMealPlans(f.data?.ok ? (f.data.by_meal_plan ?? []) : [])
    } finally {
      setLoading(false)
    }
  }, [propertyId, range])

  usePageBootstrap(load, setLoading)

  const cancelData = useMemo(() => {
    if (!cancels) return []
    return [
      { name: 'Confirmadas',  value: cancels.confirmed },
      { name: 'Check-in',     value: cancels.checked_in },
      { name: 'Check-out',    value: cancels.checked_out },
      { name: 'Canceladas',   value: cancels.cancelled },
      { name: 'No-show',      value: cancels.no_show },
    ].filter(x => x.value > 0)
  }, [cancels])

  const downloadGuestsCsv = () => {
    exportCsv(
      guests.map(g => ({
        Nome: g.full_name,
        Email: g.email ?? '',
        Estadias: g.stays,
        Noites: g.nights,
        'Gasto total (R$)': Number(g.total_spent).toFixed(2),
      })),
      `top-hospedes-${ymd(new Date())}`,
    )
  }
  const downloadGuestsPdf = () => {
    exportPdf({
      title: 'Top Hóspedes',
      subtitle: `${currentProperty?.name ?? ''} · ${range}`,
      rows: guests.map(g => ({
        Nome: g.full_name,
        Email: g.email ?? '',
        Estadias: g.stays,
        Noites: g.nights,
        'Gasto total': fmtBRL(Number(g.total_spent)),
      })),
      filename: `top-hospedes-${ymd(new Date())}`,
    })
  }

  const chart = useGlassChart()
  const { c } = chart
  /** Cor fixa por status (a cor acompanha a entidade, não a posição). */
  const statusColor = (name: string) =>
    name === 'Confirmadas' ? c.verdigris :
    name === 'Check-in'    ? c.series[2] :
    name === 'Check-out'   ? c.petroleo :
    name === 'Canceladas'  ? c.ember :
    name === 'No-show'     ? c.negative :
    c.marfim

  return (
    <div className="page-enter">
      <Header title="Relatórios analíticos" />
      <div className="mx-auto max-w-7xl px-5 md:px-10 py-8 space-y-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <Reveal className="min-w-0 max-w-2xl">
            <Link href="/manager/reports"
              className="inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast mb-4">
              <ArrowLeft size={14} strokeWidth={1.5} /> Relatórios
            </Link>
            <p className="kicker mb-3">Receita · analíticos</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">Analíticos</h1>
            <p className="mono-label mt-3">RevPAR · ADR · ocupação · receita por canal</p>
          </Reveal>
          <div role="tablist" aria-label="Período" className="glass-subtle inline-flex flex-wrap gap-1 rounded-[22px] p-1 self-start md:self-auto">
            {RANGES.map(r => (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={range === r.id}
                onClick={() => setRange(r.id)}
                className={cn(SEG_BTN, range === r.id ? SEG_ON : SEG_OFF)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <KpiCard
            icon={<TrendingUp size={16} strokeWidth={1.5} />}
            label="RevPAR"
            value={revpar ? revpar.revpar : null}
            format={fmtBRL}
            sub={revpar ? `${revpar.period_days} dias · ${fmtBRL(revpar.total_revenue)} total` : ''}
            loading={loading}
            emphasis
          />
          <KpiCard
            icon={<BedDouble size={16} strokeWidth={1.5} />}
            label="ADR"
            value={revpar ? revpar.adr : null}
            format={fmtBRL}
            sub={revpar ? `${revpar.room_nights_sold} room nights vendidas` : ''}
            loading={loading}
          />
          <KpiCard
            icon={<Percent size={16} strokeWidth={1.5} />}
            label="Ocupação"
            value={revpar ? revpar.occupancy_pct : null}
            format={fmtPct}
            sub={revpar ? `${revpar.room_nights_sold} de ${revpar.room_nights_available} noites` : ''}
            loading={loading}
          />
        </div>

        {/* Histórico mensal — dois gráficos, um eixo cada */}
        <Reveal delay={0.1} className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Panel kicker={`Ocupação · ${new Date().getFullYear()}`} title="Ocupação mensal" meta="% dos quartos">
            {history.length === 0 ? (
              <ChartEmpty loading={loading} />
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={history} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="mh-an-occ" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={c.verdigris} stopOpacity={0.3} />
                        <stop offset="100%" stopColor={c.verdigris} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid {...chart.grid} />
                    <XAxis dataKey="month_label" {...chart.axis} />
                    <YAxis {...chart.axis} tickFormatter={v => `${v}%`} domain={[0, 100]} />
                    <Tooltip
                      content={<GlassTooltip />}
                      cursor={chart.lineCursor}
                      formatter={(v: number) => [`${v}%`, 'Ocupação']}
                    />
                    <Area type="monotone" dataKey="occupancy_pct" stroke={c.verdigris} strokeWidth={2} fill="url(#mh-an-occ)"
                      dot={{ r: 3, fill: c.verdigris, strokeWidth: 0 }}
                      activeDot={{ r: 5, fill: c.ember, strokeWidth: 2, stroke: c.surface }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>

          <Panel kicker={`Receita · ${new Date().getFullYear()}`} title="Receita mensal" meta="R$">
            {history.length === 0 ? (
              <ChartEmpty loading={loading} />
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={history} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                    <defs>
                      <linearGradient id="mh-an-rev" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={c.ember} stopOpacity={0.95} />
                        <stop offset="100%" stopColor={c.ember} stopOpacity={0.55} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid {...chart.grid} />
                    <XAxis dataKey="month_label" {...chart.axis} />
                    <YAxis {...chart.axis} tickFormatter={(v) => `R$${(v / 1000).toFixed(0)}k`} />
                    <Tooltip
                      content={<GlassTooltip />}
                      cursor={chart.barCursor}
                      formatter={(v: number) => [fmtBRL(v), 'Receita']}
                    />
                    <Bar dataKey="revenue" fill="url(#mh-an-rev)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>
        </Reveal>

        {/* Receita por canal + Status reservas */}
        <Reveal delay={0.15} className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Panel kicker="Distribuição" title="Receita por canal">
            {channels.length === 0 ? (
              <ChartEmpty loading={loading} label="Sem reservas no período." />
            ) : (
              <div style={{ height: 280 }}>
                <ResponsiveContainer>
                  <BarChart data={channels} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 0 }}>
                    <defs>
                      <linearGradient id="mh-an-ch" x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0%" stopColor={c.verdigris} stopOpacity={0.7} />
                        <stop offset="100%" stopColor={c.verdigris} stopOpacity={1} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid {...chart.gridVertical} />
                    <XAxis type="number" {...chart.axis} tickFormatter={(v) => `R$${(v / 1000).toFixed(0)}k`} />
                    <YAxis type="category" dataKey="channel" {...chart.axis} width={100} />
                    <Tooltip
                      content={<GlassTooltip />}
                      cursor={chart.barCursor}
                      formatter={(v: number) => [fmtBRL(v), 'Receita']}
                    />
                    <Bar dataKey="revenue" fill="url(#mh-an-ch)" radius={[0, 4, 4, 0]} maxBarSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>

          <Panel kicker="Reservas" title="Status das reservas">
            {cancelData.length === 0 ? (
              <ChartEmpty loading={loading} label="Sem reservas no período." />
            ) : (
              <div style={{ height: 240 }}>
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      data={cancelData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={56}
                      outerRadius={88}
                      paddingAngle={2}
                      stroke={c.surface}
                      strokeWidth={2}
                    >
                      {cancelData.map(entry => (
                        <Cell key={entry.name} fill={statusColor(entry.name)} />
                      ))}
                    </Pie>
                    <Legend {...chart.legend} formatter={(v: string) => chart.legendLabel(v)} />
                    <Tooltip content={<GlassTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
            {cancels && (
              <div className="mt-4 pt-4 border-t border-bone-200 grid grid-cols-2 gap-3">
                <div>
                  <div className="mono-label">Cancelamento</div>
                  <div className="font-display text-2xl leading-tight text-ink-700 tabular-nums">
                    <CountUp value={cancels.cancellation_rate_pct} format={fmtPct} />
                  </div>
                </div>
                <div>
                  <div className="mono-label">No-show</div>
                  <div className="font-display text-2xl leading-tight text-ink-700 tabular-nums">
                    <CountUp value={cancels.no_show_rate_pct} format={fmtPct} />
                  </div>
                </div>
              </div>
            )}
          </Panel>
        </Reveal>

        {/* Regime de alimentação */}
        <Reveal delay={0.18}>
          <Panel kicker="Tarifas" title="Regime de alimentação" meta={`${mealPlans.reduce((n, m) => n + Number(m.count), 0)} reservas`}>
            {mealPlans.length === 0 ? (
              <ChartEmpty loading={loading} />
            ) : (
              <ul className="divide-y divide-bone-200">
                {(() => {
                  const total = mealPlans.reduce((n, m) => n + Number(m.revenue), 0) || 1
                  return mealPlans.map(m => (
                    <li key={m.meal_plan} className="py-2.5 grid grid-cols-[1fr_auto] gap-3 items-center">
                      <div className="min-w-0">
                        <div className="text-sm text-ink-700">{MEAL_PLAN_LABEL[m.meal_plan] ?? m.meal_plan}</div>
                        <div className="mt-1 h-1.5 rounded-full bg-bone-100 overflow-hidden">
                          <div className="h-full rounded-full bg-sage-500" style={{ width: `${(Number(m.revenue) / total) * 100}%` }} />
                        </div>
                      </div>
                      <div className="text-right font-mono text-[12px] tabular-nums text-ink-700">
                        {Number(m.revenue).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })}
                        <div className="mono-label">{m.count} reservas</div>
                      </div>
                    </li>
                  ))
                })()}
              </ul>
            )}
          </Panel>
        </Reveal>

        {/* Top hóspedes */}
        <Reveal delay={0.2}>
          <div className="card-luxury overflow-hidden">
            <div className="px-5 md:px-6 py-4 border-b border-bone-200 flex items-end justify-between gap-3 flex-wrap">
              <div>
                <p className="kicker mb-1.5">Ranking</p>
                <h2 className="font-display text-xl text-ink-700">Top hóspedes</h2>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={downloadGuestsCsv}
                  disabled={guests.length === 0}
                  className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs"
                >
                  <Download size={12} strokeWidth={1.5} />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={downloadGuestsPdf}
                  disabled={guests.length === 0}
                  className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs"
                >
                  <FileText size={12} strokeWidth={1.5} />
                  PDF
                </button>
              </div>
            </div>
            {guests.length === 0 ? (
              loading ? (
                <div className="p-5 space-y-2" aria-busy="true">
                  {[0, 1, 2].map(i => (
                    <div key={i} className="h-9 rounded-[12px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<Users size={24} strokeWidth={1.5} />}
                  title="Nenhum hóspede no período."
                  meta="ranking · vazio"
                  className="py-12"
                />
              )
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-bone-200 text-left">
                      <th className={cn(TH, 'w-12')}>#</th>
                      <th className={TH}>Hóspede</th>
                      <th className={TH}>Email</th>
                      <th className={cn(TH, 'text-right')}>Estadias</th>
                      <th className={cn(TH, 'text-right')}>Noites</th>
                      <th className={cn(TH, 'text-right')}>Gasto total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-bone-200">
                    {guests.map((g, i) => (
                      <tr key={g.guest_id}>
                        <td className={cn('px-3 py-2.5 font-display text-base leading-none tabular-nums', i < 3 ? 'text-clay-500' : 'text-ink-300')}>
                          {String(i + 1).padStart(2, '0')}
                        </td>
                        <td className="px-3 py-2.5 text-sm text-ink-700">{g.full_name}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-ink-400">{g.email ?? '—'}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-700">{g.stays}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-700">{g.nights}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-ink-700">{fmtBRL(Number(g.total_spent))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Reveal>
      </div>
    </div>
  )
}

const SEG_BTN = 'rounded-full px-3.5 py-1.5 text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh'
const SEG_ON = 'mh-nav-pill text-ink-700 font-medium'
const SEG_OFF = 'text-ink-400 hover:text-ink-700'
const TH = 'px-3 py-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400'

function Panel({
  kicker, title, meta, children,
}: {
  kicker?: string
  title: string
  meta?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="card-luxury p-5 md:p-6">
      <div className="flex items-start justify-between gap-4 mb-5">
        <div className="min-w-0">
          {kicker && <p className="kicker mb-1.5">{kicker}</p>}
          <h2 className="font-display text-xl text-ink-700">{title}</h2>
        </div>
        {meta && <span className="mono-label shrink-0">{meta}</span>}
      </div>
      {children}
    </div>
  )
}

function ChartEmpty({ loading, label = 'Sem dados no período.' }: { loading: boolean; label?: string }) {
  if (loading) {
    return <div className="h-56 rounded-[14px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" aria-busy="true" />
  }
  return (
    <div className="h-56 flex flex-col items-center justify-center text-center">
      <AlertCircle size={18} strokeWidth={1.5} className="text-ink-300 mb-2" />
      <p className="font-display text-lg text-ink-500">{label}</p>
      <p className="mono-label mt-2">ajuste o período</p>
    </div>
  )
}

function KpiCard({
  icon, label, value, format, sub, loading, emphasis,
}: {
  icon: React.ReactNode
  label: string
  value: number | null
  format: (n: number) => string
  sub: string
  loading: boolean
  emphasis?: boolean
}) {
  return (
    <div className={cn('card-luxury p-5', emphasis && 'liquid-edge')}>
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span className="text-ink-300 shrink-0">{icon}</span>
      </div>
      <div className="mt-3 font-display text-[36px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
        {loading ? (
          <span className="inline-block h-9 w-32 rounded-full skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10 align-middle" aria-busy="true" />
        ) : value === null ? '—' : (
          <CountUp value={value} format={format} />
        )}
      </div>
      {sub && <div className="mono-label mt-3 truncate">{sub}</div>}
    </div>
  )
}
