'use client'

/**
 * Forecast & Budget — previsão de ocupação 90/180d, receita projetada e
 * orçamento anual com variação por categoria.
 *
 * Backend: forecast_occupancy, forecast_revenue, budget_vs_actual,
 * budget_year_summary (migration 084).
 *
 * 3 abas:
 *   1. Ocupação — área chart com on_books + pickup + yoy stacked
 *   2. Receita — bar chart receita projetada por dia + total horizon
 *   3. Orçamento — heatmap mês × categoria (under/on_track/over)
 */

import { useCallback, useEffect, useState } from 'react'
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, ReferenceLine, Legend,
} from 'recharts'
import {
  Calendar, TrendingUp, BarChart3, Target,
  AlertTriangle, CheckCircle2, ChevronRight, Wallet,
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

type OccDay = {
  date: string
  days_out: number
  on_books: number
  on_books_pct: number
  pickup_proj_pct: number
  yoy_pct: number
  forecast_pct: number
}

type OccResult = {
  ok: boolean
  horizon_days: number
  total_rooms: number
  pickup_velocity_per_day: number
  days: OccDay[]
}

type RevDay = {
  date: string
  days_out: number
  revenue_obooks: number
  revenue_pickup_proj: number
  revenue_total_proj: number
}

type RevResult = {
  ok: boolean
  horizon_days: number
  avg_rate: number
  total_rooms: number
  days: RevDay[]
}

type BudgetCell = {
  category: string
  month: number
  budgeted: number
  actual: number
  variance: number
  variance_pct: number
  status: 'no_budget' | 'under' | 'on_track' | 'over_warn' | 'over_critical'
}

type BudgetSummary = {
  ok: boolean
  year: number
  total_budget: number
  total_actual_ytd: number
  months_elapsed: number
  projection_eoy: number
  utilization_pct: number
  projection_vs_budget_pct: number
  projection_status: BudgetCell['status']
}

const STATUS_CLS: Record<BudgetCell['status'], string> = {
  no_budget:     'bg-ink-700/[0.04] dark:bg-bone-100/[0.04] text-ink-300',
  under:         'bg-sage-500/10 text-sage-700',
  on_track:      'bg-sage-500/20 text-sage-700',
  over_warn:     'bg-clay-400/15 text-clay-600',
  over_critical: 'bg-status-alert/20 text-status-alert-text',
}

const STATUS_LABEL: Record<BudgetCell['status'], string> = {
  no_budget:     'Sem orçamento',
  under:         'Abaixo do orçado',
  on_track:      'Dentro do orçado',
  over_warn:     'Acima 5-20%',
  over_critical: 'Acima 20%+',
}

const MONTH_NAMES = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']

function formatBRL(v: number): string {
  return v.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function formatBRLshort(v: number): string {
  if (Math.abs(v) >= 1000000) return `R$ ${(v / 1000000).toFixed(1)}M`
  if (Math.abs(v) >= 1000)    return `R$ ${(v / 1000).toFixed(1)}k`
  return formatBRL(v)
}
function formatDateBR(d: string): string {
  const [y, m, day] = d.split('-').map(Number)
  return `${String(day).padStart(2, '0')}/${String(m).padStart(2, '0')}`
}

type Tab = 'occupancy' | 'revenue' | 'budget'

export default function ForecastPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [tab, setTab] = useState<Tab>('occupancy')
  const [horizon, setHorizon] = useState<30 | 60 | 90 | 180>(90)
  const [year, setYear] = useState(new Date().getFullYear())

  const [loading, setLoading] = useState(true)
  const [occ, setOcc] = useState<OccResult | null>(null)
  const [rev, setRev] = useState<RevResult | null>(null)
  const [budget, setBudget] = useState<{ cells: BudgetCell[] } | null>(null)
  const [summary, setSummary] = useState<BudgetSummary | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const [oRes, rRes, bRes, sRes] = await Promise.all([
      supabase.rpc('forecast_occupancy', { p_property_id: propertyId, p_days_ahead: horizon }),
      supabase.rpc('forecast_revenue',   { p_property_id: propertyId, p_days_ahead: horizon }),
      supabase.rpc('budget_vs_actual',   { p_property_id: propertyId, p_year: year }),
      supabase.rpc('budget_year_summary', { p_property_id: propertyId, p_year: year }),
    ])
    if (!oRes.error) setOcc(oRes.data as OccResult)
    if (!rRes.error) setRev(rRes.data as RevResult)
    if (!bRes.error) setBudget(bRes.data as { cells: BudgetCell[] })
    if (!sRes.error) setSummary(sRes.data as BudgetSummary)
    setLoading(false)
  }, [propertyId, horizon, year])

  usePageBootstrap(load, setLoading)

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.forecast', 'Forecast & Budget')} />
      <div className="mx-auto max-w-[1440px] px-5 md:px-10 lg:px-16 py-8 md:py-10 space-y-7">
        <Reveal>
          <header className="max-w-2xl">
            <p className="kicker mb-3">Receita · previsão e orçamento</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">
              Forecast & Budget
            </h1>
            <p className="mt-2 text-sm text-ink-400">
              Ocupação prevista até 180 dias, receita projetada e orçamento anual por categoria.
            </p>
          </header>
        </Reveal>

        {/* Abas + janela */}
        <Reveal delay={0.05} className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div role="tablist" aria-label="Seções" className="glass-subtle inline-flex items-center gap-1 rounded-full p-1 overflow-x-auto max-w-full self-start">
            {([
              { id: 'occupancy', label: 'Ocupação', icon: <Calendar size={13} strokeWidth={1.5} /> },
              { id: 'revenue',   label: 'Receita projetada', icon: <TrendingUp size={13} strokeWidth={1.5} /> },
              { id: 'budget',    label: 'Orçamento anual', icon: <Target size={13} strokeWidth={1.5} /> },
            ] as const).map(tab_ => (
              <button key={tab_.id} role="tab" aria-selected={tab === tab_.id} onClick={() => setTab(tab_.id as Tab)}
                className={cn(SEG_BTN, '!text-sm !px-4', tab === tab_.id ? SEG_ON : SEG_OFF)}>
                {tab_.icon}{tab_.label}
              </button>
            ))}
          </div>

          {(tab === 'occupancy' || tab === 'revenue') && (
            <div className="flex items-center gap-3">
              <span className="kicker">Horizonte</span>
              <div className="glass-subtle inline-flex items-center gap-1 rounded-full p-1">
                {[30, 60, 90, 180].map(h => (
                  <button key={h} onClick={() => setHorizon(h as 30 | 60 | 90 | 180)} aria-pressed={horizon === h}
                    className={cn(SEG_BTN, horizon === h ? SEG_ON : SEG_OFF)}>
                    <span className="font-mono tabular-nums">{h}</span>d
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'budget' && (
            <div className="flex items-center gap-3">
              <span className="kicker">Ano</span>
              <div className="glass-subtle inline-flex items-center gap-1 rounded-full p-1">
                {[year - 1, year, year + 1].map(y => (
                  <button key={y} onClick={() => setYear(y)} aria-pressed={year === y}
                    className={cn(SEG_BTN, 'font-mono tabular-nums', year === y ? SEG_ON : SEG_OFF)}>
                    {y}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Reveal>

        {loading ? (
          <div className="space-y-5" aria-busy="true" aria-live="polite">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map(i => (
                <div key={i} className="h-28 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
              ))}
            </div>
            <div className="h-80 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            <span className="sr-only">Carregando previsão</span>
          </div>
        ) : (
          <>
            {tab === 'occupancy' && (occ && occ.days.length > 0 ? <OccupancyTab occ={occ} /> : <NoData />)}
            {tab === 'revenue'   && (rev && rev.days.length > 0 ? <RevenueTab rev={rev} /> : <NoData />)}
            {tab === 'budget'    && (budget && summary ? <BudgetTab cells={budget.cells} summary={summary} /> : <NoData />)}
          </>
        )}
      </div>
    </div>
  )
}

const SEG_BTN = 'rounded-full px-3.5 py-1.5 text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh'
const SEG_ON = 'mh-nav-pill text-ink-700 font-medium'
const SEG_OFF = 'text-ink-400 hover:text-ink-700'

function NoData() {
  return (
    <div className="card-luxury">
      <EmptyState
        icon={<BarChart3 size={24} strokeWidth={1.5} />}
        title="Sem dados para este recorte."
        description="Ajuste o horizonte ou o ano. Não foi possível montar a previsão com o histórico atual."
        meta="forecast · sem pontos"
      />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 1 — Ocupação
// ─────────────────────────────────────────────────────────────────

function OccupancyTab({ occ }: { occ: OccResult }) {
  const chart = useGlassChart()
  const { c } = chart
  const avgForecast = occ.days.reduce((s, d) => s + d.forecast_pct, 0) / Math.max(1, occ.days.length)
  const peakDay = occ.days.reduce((max, d) => d.forecast_pct > max.forecast_pct ? d : max, occ.days[0])
  const lowDay = occ.days.reduce((min, d) => d.forecast_pct < min.forecast_pct ? d : min, occ.days[0])
  const seriesLabel = (name: string) =>
    name === 'on_books_pct' ? 'On-the-books' :
    name === 'pickup_proj_pct' ? 'Pickup proj.' :
    name === 'forecast_pct' ? 'Forecast' : name

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KPI label="Ocupação média" value={avgForecast} format={n => `${n.toFixed(1)}%`} />
        <KPI label="Pico previsto"
          value={peakDay.forecast_pct} format={n => `${n.toFixed(0)}%`}
          hint={formatDateBR(peakDay.date)} tone="success" />
        <KPI label="Vale previsto"
          value={lowDay.forecast_pct} format={n => `${n.toFixed(0)}%`}
          hint={formatDateBR(lowDay.date)} tone="attention" />
        <KPI label="Ritmo de pickup"
          value={occ.pickup_velocity_per_day}
          format={n => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}/dia`}
          hint="média 14 dias" />
      </div>

      <Reveal delay={0.1}>
        <div className="card-luxury p-5 md:p-6">
          <div className="flex items-start justify-between gap-4 mb-1">
            <div>
              <p className="kicker mb-1.5">Ocupação</p>
              <h2 className="font-display text-xl text-ink-700">Prevista por dia</h2>
            </div>
            <span className="mono-label shrink-0">{occ.total_rooms} quartos</span>
          </div>
          <p className="text-xs text-ink-400 mb-5 max-w-2xl">
            On-the-books são reservas confirmadas. Forecast combina pickup recente e o mesmo dia do ano anterior.
          </p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={occ.days} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="mh-fc-ob" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={c.verdigris} stopOpacity={0.32} />
                    <stop offset="100%" stopColor={c.verdigris} stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="mh-fc-fc" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={c.petroleo} stopOpacity={0.12} />
                    <stop offset="100%" stopColor={c.petroleo} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...chart.grid} />
                <XAxis dataKey="date" {...chart.axis}
                  tickFormatter={formatDateBR}
                  interval={Math.max(0, Math.floor(occ.days.length / 12))} />
                <YAxis {...chart.axis} tickFormatter={v => `${v}%`} domain={[0, 100]} />
                <Tooltip
                  content={<GlassTooltip />}
                  cursor={chart.lineCursor}
                  labelFormatter={formatDateBR}
                  formatter={(v: number, name: string) => [`${v}%`, seriesLabel(name)]} />
                <Legend {...chart.legend} formatter={(v: string) => chart.legendLabel(seriesLabel(v))} />
                <ReferenceLine y={80} stroke={c.ember} strokeOpacity={0.7} strokeDasharray="2 4"
                  label={{ value: 'lotação 80%', fontSize: 10, fill: c.ember, position: 'insideTopRight' }} />
                <Area type="monotone" dataKey="on_books_pct" stroke={c.verdigris} fill="url(#mh-fc-ob)" strokeWidth={2} name="on_books_pct" activeDot={{ r: 4, strokeWidth: 2, stroke: c.surface }} />
                <Area type="monotone" dataKey="forecast_pct" stroke={c.petroleo} fill="url(#mh-fc-fc)" strokeWidth={1.5} strokeDasharray="4 3" name="forecast_pct" activeDot={{ r: 4, strokeWidth: 2, stroke: c.surface }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </Reveal>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 2 — Receita
// ─────────────────────────────────────────────────────────────────

function RevenueTab({ rev }: { rev: RevResult }) {
  const chart = useGlassChart()
  const { c } = chart
  const totalObooks = rev.days.reduce((s, d) => s + Number(d.revenue_obooks), 0)
  const totalProj   = rev.days.reduce((s, d) => s + Number(d.revenue_total_proj), 0)
  const gap = totalProj - totalObooks
  const seriesLabel = (name: string) => name === 'revenue_obooks' ? 'On-the-books' : 'Pickup proj.'

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KPI label="On-the-books"
          value={totalObooks} format={formatBRLshort}
          hint="garantida" tone="success" />
        <KPI label="Pickup projetado"
          value={gap} format={formatBRLshort}
          hint="a fechar" />
        <KPI label="Total projetado"
          value={totalProj} format={formatBRLshort}
          hint={`próximos ${rev.horizon_days} dias`} emphasis />
        <KPI label="ADR base"
          value={rev.avg_rate} format={formatBRLshort}
          hint="média 30 dias" />
      </div>

      <Reveal delay={0.1}>
        <div className="card-luxury p-5 md:p-6">
          <div className="flex items-start justify-between gap-4 mb-5">
            <div>
              <p className="kicker mb-1.5">Receita</p>
              <h2 className="font-display text-xl text-ink-700">Projetada por dia</h2>
            </div>
            <span className="mono-label shrink-0">ADR {formatBRLshort(rev.avg_rate)}</span>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rev.days} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <defs>
                  <linearGradient id="mh-fc-rev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={c.verdigris} stopOpacity={1} />
                    <stop offset="100%" stopColor={c.verdigris} stopOpacity={0.7} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...chart.grid} />
                <XAxis dataKey="date" {...chart.axis}
                  tickFormatter={formatDateBR}
                  interval={Math.max(0, Math.floor(rev.days.length / 12))} />
                <YAxis {...chart.axis} tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip
                  content={<GlassTooltip />}
                  cursor={chart.barCursor}
                  labelFormatter={formatDateBR}
                  formatter={(v: number, name: string) => [formatBRL(v), seriesLabel(name)]} />
                <Legend {...chart.legend} formatter={(v: string) => chart.legendLabel(seriesLabel(v))} />
                <Bar dataKey="revenue_obooks" stackId="a" fill="url(#mh-fc-rev)" name="revenue_obooks" maxBarSize={28} />
                <Bar dataKey="revenue_pickup_proj" stackId="a" fill={c.marfim} fillOpacity={0.55} name="revenue_pickup_proj" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </Reveal>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 3 — Orçamento
// ─────────────────────────────────────────────────────────────────

function BudgetTab({ cells, summary }: { cells: BudgetCell[]; summary: BudgetSummary }) {
  const categories = Array.from(new Set(cells.map(c => c.category))).sort()
  const projTone: KpiTone =
    summary.projection_status === 'under' ? 'success' :
    summary.projection_status === 'on_track' ? 'neutral' :
    summary.projection_status === 'over_warn' ? 'attention' : 'alert'

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KPI label="Orçado anual"
          value={summary.total_budget} format={formatBRLshort} />
        <KPI label="Realizado YTD"
          value={summary.total_actual_ytd} format={formatBRLshort}
          hint={`${summary.months_elapsed} meses · ${summary.utilization_pct}%`} />
        <KPI label="Projeção fim do ano"
          value={summary.projection_eoy} format={formatBRLshort}
          hint={`${summary.projection_vs_budget_pct}% do orçado`}
          tone={projTone} />
        <KPI label="Status"
          value={
            summary.projection_status === 'under' ? 'Subutilizado' :
            summary.projection_status === 'on_track' ? 'No alvo' :
            summary.projection_status === 'over_warn' ? 'Estouro leve' :
            summary.projection_status === 'over_critical' ? 'Estouro crítico' : '—'
          }
          tone={projTone} />
      </div>

      {/* Heatmap mês × categoria */}
      <Reveal delay={0.1}>
        <div className="card-luxury p-5 md:p-6">
          <div className="flex items-start justify-between gap-4 flex-wrap mb-5">
            <div>
              <p className="kicker mb-1.5">Orçamento {summary.year}</p>
              <h2 className="font-display text-xl text-ink-700">Orçado × realizado</h2>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              {(['under', 'on_track', 'over_warn', 'over_critical'] as const).map(st => (
                <span key={st} className="inline-flex items-center gap-1.5 text-[11px] text-ink-500">
                  <span className={cn('h-2.5 w-2.5 rounded-[4px]', STATUS_CLS[st])} aria-hidden />
                  {STATUS_LABEL[st]}
                </span>
              ))}
            </div>
          </div>
          {categories.length === 0 ? (
            <EmptyState title="Nenhuma categoria orçada." meta={`orçamento · ${summary.year}`} className="py-10" />
          ) : (
            <div className="overflow-x-auto -mx-1">
              <table className="w-full text-xs border-separate border-spacing-0">
                <thead>
                  <tr>
                    <th className="text-left px-2 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400">Categoria</th>
                    {MONTH_NAMES.map(m => (
                      <th key={m} className="text-center px-1 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400">{m}</th>
                    ))}
                    <th className="text-right px-2 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400">Ano</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map(cat => {
                    const catCells = cells.filter(c => c.category === cat)
                    const totalBud = catCells.reduce((s, c) => s + Number(c.budgeted), 0)
                    const totalAct = catCells.reduce((s, c) => s + Number(c.actual), 0)
                    const totalVar = totalBud > 0 ? ((totalAct - totalBud) / totalBud * 100) : 0
                    return (
                      <tr key={cat}>
                        <td className="px-2 py-1.5 text-ink-700 font-medium whitespace-nowrap border-b border-bone-100">{cat}</td>
                        {MONTH_NAMES.map((_, idx) => {
                          const cell = catCells.find(c => c.month === idx + 1)
                          if (!cell) return <td key={idx} className="p-0.5 border-b border-bone-100" />
                          return (
                            <td key={idx} className="p-0.5 border-b border-bone-100">
                              <div className={cn(
                                'rounded-[8px] px-1.5 py-1.5 text-center cursor-help transition-transform duration-mh-fast ease-mh hover:scale-[1.04]',
                                STATUS_CLS[cell.status]
                              )}
                              title={`${MONTH_NAMES[idx]}: orçado ${formatBRL(Number(cell.budgeted))} · real ${formatBRL(Number(cell.actual))} · var ${cell.variance_pct}% [${STATUS_LABEL[cell.status]}]`}>
                                <div className="font-mono text-[10px] font-medium tabular-nums">
                                  {Number(cell.actual) > 0 ? formatBRLshort(Number(cell.actual)) : '—'}
                                </div>
                                {Number(cell.actual) > 0 && (
                                  <div className="font-mono text-[9px] mt-0.5 tabular-nums opacity-80">
                                    {cell.variance_pct > 0 ? '+' : ''}{cell.variance_pct}%
                                  </div>
                                )}
                              </div>
                            </td>
                          )
                        })}
                        <td className="px-2 py-1.5 text-right whitespace-nowrap border-b border-bone-100">
                          <div className="font-mono text-[11px] text-ink-700 tabular-nums">{formatBRLshort(totalAct)} / {formatBRLshort(totalBud)}</div>
                          <div className={cn('font-mono text-[10px] tabular-nums',
                            totalVar > 20 ? 'text-status-alert-text' :
                            totalVar > 5 ? 'text-clay-600' :
                            'text-sage-700')}>
                            {totalVar > 0 ? '+' : ''}{totalVar.toFixed(1)}%
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Reveal>

      {/* Alertas */}
      {(() => {
        const overCritical = cells.filter(c => c.status === 'over_critical' && Number(c.actual) > 0)
        if (overCritical.length === 0) return null
        return (
          <Reveal delay={0.15}>
            <div className="card-luxury p-5 border-status-alert-border">
              <h3 className="text-status-alert-text font-mono text-[11px] uppercase tracking-[0.12em] mb-3 inline-flex items-center gap-1.5">
                <AlertTriangle size={13} strokeWidth={1.5} />
                {overCritical.length} {overCritical.length === 1 ? 'estouro crítico' : 'estouros críticos'}
              </h3>
              <ul className="space-y-1.5">
                {overCritical.slice(0, 5).map(c => (
                  <li key={`${c.category}-${c.month}`} className="text-xs text-ink-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-medium text-ink-700">{c.category}</span>
                    <span className="text-ink-200">·</span>
                    <span className="font-mono">{MONTH_NAMES[c.month - 1]}</span>
                    <span className="text-ink-200">·</span>
                    <span className="font-mono text-status-alert-text">+{c.variance_pct}%</span>
                    <span className="text-ink-200">·</span>
                    <span className="font-mono tabular-nums">{formatBRL(Number(c.actual))} de {formatBRL(Number(c.budgeted))}</span>
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
        )
      })()}
    </div>
  )
}

type KpiTone = 'neutral' | 'success' | 'attention' | 'alert'

function KPI({
  label, value, format, hint, tone = 'neutral', emphasis,
}: {
  label: string
  value: number | string
  format?: (n: number) => string
  hint?: string
  tone?: KpiTone
  emphasis?: boolean
}) {
  const cls = tone === 'success' ? 'text-sage-600' :
              tone === 'attention' ? 'text-clay-500' :
              tone === 'alert' ? 'text-status-alert' :
              'text-ink-700'
  return (
    <div className={cn('card-luxury p-4 md:p-5', emphasis && 'liquid-edge')}>
      <div className="kicker">{label}</div>
      <div className={cn('mt-3 font-display leading-none tracking-[-0.02em] tabular-nums', typeof value === 'number' ? 'text-[32px]' : 'text-[26px]', cls)}>
        {typeof value === 'number' ? <CountUp value={value} format={format} /> : value}
      </div>
      {hint && <div className="mono-label mt-2.5 truncate">{hint}</div>}
    </div>
  )
}
