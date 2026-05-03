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
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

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
  no_budget:     'bg-bone-50 text-ink-300',
  under:         'bg-sage-100 text-sage-800',
  on_track:      'bg-sage-50 text-sage-700',
  over_warn:     'bg-clay-100 text-clay-800',
  over_critical: 'bg-clay-200 text-clay-900',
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
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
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
  const { t } = useTheme()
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
    if (authLoading || !currentUser || !propertyId) return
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
  }, [propertyId, authLoading, currentUser, horizon, year])

  usePageBootstrap(load, setLoading)

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Forecast & Budget" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
            Forecast & Budget
          </h1>
          <p className="text-sm text-ink-400">
            Previsão de ocupação até 180 dias, receita projetada e orçamento anual com variação por categoria.
          </p>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-bone-100 rounded-xl p-1 overflow-x-auto">
          {([
            { id: 'occupancy', label: 'Ocupação', icon: <Calendar size={13} strokeWidth={1.5} /> },
            { id: 'revenue',   label: 'Receita projetada', icon: <TrendingUp size={13} strokeWidth={1.5} /> },
            { id: 'budget',    label: 'Orçamento anual', icon: <Target size={13} strokeWidth={1.5} /> },
          ] as const).map(tt => (
            <button key={tt.id} onClick={() => setTab(tt.id as Tab)}
              className={cn(
                'flex-shrink-0 flex-1 min-w-fit py-2 px-3 rounded-lg text-sm transition-all whitespace-nowrap inline-flex items-center justify-center gap-1.5',
                tab === tt.id ? 'bg-white text-ink-700 shadow-sm font-medium' : 'text-ink-500 hover:text-ink-700'
              )}>
              {tt.icon}{tt.label}
            </button>
          ))}
        </div>

        {/* Horizon picker (forecast) ou year picker (budget) */}
        {(tab === 'occupancy' || tab === 'revenue') && (
          <div className="flex items-center gap-2">
            <span className="text-[11px] uppercase tracking-wider text-ink-400 mr-2">Horizonte</span>
            {[30, 60, 90, 180].map(h => (
              <button key={h} onClick={() => setHorizon(h as 30 | 60 | 90 | 180)}
                className={cn(
                  'text-xs px-3 py-1.5 rounded-full border transition-colors',
                  horizon === h ? 'bg-ink-700 text-bone-50 border-ink-700'
                                : 'bg-bone-50 text-ink-500 border-bone-200 hover:border-ink-300'
                )}>
                {h} dias
              </button>
            ))}
          </div>
        )}

        {tab === 'budget' && (
          <div className="flex items-center gap-2">
            <span className="text-[11px] uppercase tracking-wider text-ink-400 mr-2">Ano</span>
            {[year - 1, year, year + 1].map(y => (
              <button key={y} onClick={() => setYear(y)}
                className={cn(
                  'text-xs px-3 py-1.5 rounded-full border transition-colors',
                  year === y ? 'bg-ink-700 text-bone-50 border-ink-700'
                             : 'bg-bone-50 text-ink-500 border-bone-200 hover:border-ink-300'
                )}>
                {y}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : (
          <>
            {tab === 'occupancy' && occ && <OccupancyTab occ={occ} />}
            {tab === 'revenue'   && rev && <RevenueTab rev={rev} />}
            {tab === 'budget'    && budget && summary && <BudgetTab cells={budget.cells} summary={summary} />}
          </>
        )}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 1 — Ocupação
// ─────────────────────────────────────────────────────────────────

function OccupancyTab({ occ }: { occ: OccResult }) {
  const avgForecast = occ.days.reduce((s, d) => s + d.forecast_pct, 0) / Math.max(1, occ.days.length)
  const peakDay = occ.days.reduce((max, d) => d.forecast_pct > max.forecast_pct ? d : max, occ.days[0])
  const lowDay = occ.days.reduce((min, d) => d.forecast_pct < min.forecast_pct ? d : min, occ.days[0])

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KPI label="Ocupação média" value={`${avgForecast.toFixed(1)}%`} tone="primary" />
        <KPI label="Pico previsto"
          value={`${peakDay.forecast_pct.toFixed(0)}%`}
          hint={formatDateBR(peakDay.date)} tone="success" />
        <KPI label="Vale previsto"
          value={`${lowDay.forecast_pct.toFixed(0)}%`}
          hint={formatDateBR(lowDay.date)} tone="alert" />
        <KPI label="Velocidade pickup"
          value={`${occ.pickup_velocity_per_day}/dia`}
          hint="média 14d" />
      </div>

      <div className="card-luxury p-5">
        <h2 className="font-display text-base text-ink-700 mb-3">Ocupação prevista por dia</h2>
        <p className="text-xs text-ink-400 mb-4">
          On-the-books = reservas confirmadas. Pickup = projeção baseada em pickup pace recente.
          YoY = mesmo dia do ano anterior. Forecast = combinação ponderada.
        </p>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={occ.days}>
              <defs>
                <linearGradient id="ob" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#3E5435" stopOpacity={0.6} />
                  <stop offset="95%" stopColor="#3E5435" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="fc" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#1C1C17" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#1C1C17" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E8E0D4" vertical={false} />
              <XAxis dataKey="date"
                tick={{ fontSize: 10, fill: '#a39481' }} axisLine={false} tickLine={false}
                tickFormatter={formatDateBR}
                interval={Math.max(0, Math.floor(occ.days.length / 12))} />
              <YAxis
                tick={{ fontSize: 10, fill: '#a39481' }} axisLine={false} tickLine={false}
                tickFormatter={v => `${v}%`} domain={[0, 100]} />
              <Tooltip
                contentStyle={{ borderRadius: 8, border: '1px solid #E8E0D4', backgroundColor: '#FBF9F5', fontSize: 12 }}
                labelFormatter={formatDateBR}
                formatter={(v: number, name: string) => [`${v}%`,
                  name === 'on_books_pct' ? 'On-the-books' :
                  name === 'pickup_proj_pct' ? 'Pickup proj.' :
                  name === 'forecast_pct' ? 'Forecast' : name]} />
              <Area type="monotone" dataKey="on_books_pct" stroke="#3E5435" fill="url(#ob)" strokeWidth={2} name="on_books_pct" />
              <Area type="monotone" dataKey="forecast_pct" stroke="#1C1C17" fill="url(#fc)" strokeWidth={1.5} strokeDasharray="4 2" name="forecast_pct" />
              <ReferenceLine y={80} stroke="#CC8B62" strokeDasharray="2 2" label={{ value: 'Lotação 80%', fontSize: 10, fill: '#CC8B62', position: 'right' }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 2 — Receita
// ─────────────────────────────────────────────────────────────────

function RevenueTab({ rev }: { rev: RevResult }) {
  const totalObooks = rev.days.reduce((s, d) => s + Number(d.revenue_obooks), 0)
  const totalProj   = rev.days.reduce((s, d) => s + Number(d.revenue_total_proj), 0)
  const gap = totalProj - totalObooks

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KPI label="Receita on-the-books"
          value={formatBRLshort(totalObooks)}
          hint="garantida" tone="success" />
        <KPI label="Pickup projetado"
          value={formatBRLshort(gap)}
          hint="a fechar" tone="primary" />
        <KPI label="Total projetado"
          value={formatBRLshort(totalProj)}
          hint={`próximos ${rev.horizon_days}d`} tone="primary" />
        <KPI label="ADR base"
          value={formatBRLshort(rev.avg_rate)}
          hint="média 30d" />
      </div>

      <div className="card-luxury p-5">
        <h2 className="font-display text-base text-ink-700 mb-4">Receita projetada por dia</h2>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rev.days}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E8E0D4" vertical={false} />
              <XAxis dataKey="date"
                tick={{ fontSize: 10, fill: '#a39481' }} axisLine={false} tickLine={false}
                tickFormatter={formatDateBR}
                interval={Math.max(0, Math.floor(rev.days.length / 12))} />
              <YAxis tick={{ fontSize: 10, fill: '#a39481' }} axisLine={false} tickLine={false}
                tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
              <Tooltip
                contentStyle={{ borderRadius: 8, border: '1px solid #E8E0D4', backgroundColor: '#FBF9F5', fontSize: 12 }}
                labelFormatter={formatDateBR}
                formatter={(v: number, name: string) => [formatBRL(v),
                  name === 'revenue_obooks' ? 'On-the-books' : 'Pickup proj.']} />
              <Legend formatter={v => v === 'revenue_obooks' ? 'On-the-books' : 'Pickup proj.'} wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="revenue_obooks" stackId="a" fill="#3E5435" name="revenue_obooks" />
              <Bar dataKey="revenue_pickup_proj" stackId="a" fill="#a39481" name="revenue_pickup_proj" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 3 — Orçamento
// ─────────────────────────────────────────────────────────────────

function BudgetTab({ cells, summary }: { cells: BudgetCell[]; summary: BudgetSummary }) {
  const categories = Array.from(new Set(cells.map(c => c.category))).sort()

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KPI label="Orçado anual"
          value={formatBRLshort(summary.total_budget)} />
        <KPI label="Realizado YTD"
          value={formatBRLshort(summary.total_actual_ytd)}
          hint={`${summary.months_elapsed} meses · ${summary.utilization_pct}%`} />
        <KPI label="Projeção fim do ano"
          value={formatBRLshort(summary.projection_eoy)}
          hint={`${summary.projection_vs_budget_pct}% do orçado`}
          tone={summary.projection_status === 'under' ? 'success' :
                summary.projection_status === 'on_track' ? 'primary' :
                summary.projection_status === 'over_warn' ? 'attention' : 'alert'} />
        <KPI label="Status"
          value={
            summary.projection_status === 'under' ? 'Subutilizado' :
            summary.projection_status === 'on_track' ? 'No alvo' :
            summary.projection_status === 'over_warn' ? 'Estouro leve' :
            summary.projection_status === 'over_critical' ? 'Estouro crítico' : '—'
          }
          tone={summary.projection_status === 'under' ? 'success' :
                summary.projection_status === 'on_track' ? 'primary' :
                summary.projection_status === 'over_warn' ? 'attention' : 'alert'} />
      </div>

      {/* Heatmap mês × categoria */}
      <div className="card-luxury p-5">
        <h2 className="font-display text-base text-ink-700 mb-2">Variação budget × realizado</h2>
        <p className="text-xs text-ink-400 mb-4">
          Verde claro = abaixo do orçado · verde = no alvo · clay = 5-20% acima · clay forte = +20%
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className="text-left p-2 text-[10px] uppercase tracking-wider text-ink-400">Categoria</th>
                {MONTH_NAMES.map(m => (
                  <th key={m} className="text-center p-2 text-[10px] uppercase tracking-wider text-ink-400">{m}</th>
                ))}
                <th className="text-right p-2 text-[10px] uppercase tracking-wider text-ink-400">Total ano</th>
              </tr>
            </thead>
            <tbody>
              {categories.map(cat => {
                const catCells = cells.filter(c => c.category === cat)
                const totalBud = catCells.reduce((s, c) => s + Number(c.budgeted), 0)
                const totalAct = catCells.reduce((s, c) => s + Number(c.actual), 0)
                const totalVar = totalBud > 0 ? ((totalAct - totalBud) / totalBud * 100) : 0
                return (
                  <tr key={cat} className="border-b border-bone-100 last:border-0">
                    <td className="p-2 text-ink-700 font-medium">{cat}</td>
                    {MONTH_NAMES.map((_, idx) => {
                      const cell = catCells.find(c => c.month === idx + 1)
                      if (!cell) return <td key={idx} className="p-1" />
                      return (
                        <td key={idx} className="p-0.5">
                          <div className={cn(
                            'rounded p-1.5 text-center transition-colors cursor-help',
                            STATUS_CLS[cell.status]
                          )}
                          title={`${MONTH_NAMES[idx]}: orçado ${formatBRL(Number(cell.budgeted))} · real ${formatBRL(Number(cell.actual))} · var ${cell.variance_pct}% [${STATUS_LABEL[cell.status]}]`}>
                            <div className="text-[10px] font-medium">
                              {Number(cell.actual) > 0 ? formatBRLshort(Number(cell.actual)) : '—'}
                            </div>
                            {Number(cell.actual) > 0 && (
                              <div className="text-[9px] mt-0.5">
                                {cell.variance_pct > 0 ? '+' : ''}{cell.variance_pct}%
                              </div>
                            )}
                          </div>
                        </td>
                      )
                    })}
                    <td className="p-2 text-right">
                      <div className="text-ink-700 font-medium">{formatBRLshort(totalAct)} / {formatBRLshort(totalBud)}</div>
                      <div className={cn('text-[10px]',
                        totalVar > 20 ? 'text-clay-700' :
                        totalVar > 5 ? 'text-clay-500' :
                        totalVar > -10 ? 'text-sage-700' : 'text-sage-600')}>
                        {totalVar > 0 ? '+' : ''}{totalVar.toFixed(1)}%
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Alerts */}
      {(() => {
        const overCritical = cells.filter(c => c.status === 'over_critical' && Number(c.actual) > 0)
        if (overCritical.length === 0) return null
        return (
          <div className="card-luxury p-4 border-l-4 border-l-clay-500">
            <h3 className="text-[11px] uppercase tracking-wider text-clay-700 mb-2 inline-flex items-center gap-1">
              <AlertTriangle size={12} strokeWidth={1.5} />
              {overCritical.length} estouro{overCritical.length === 1 ? '' : 's'} crítico{overCritical.length === 1 ? '' : 's'}
            </h3>
            <div className="space-y-1">
              {overCritical.slice(0, 5).map(c => (
                <div key={`${c.category}-${c.month}`} className="text-xs text-ink-600 inline-flex items-center gap-2">
                  <span className="font-medium">{c.category}</span>
                  <span className="text-ink-400">·</span>
                  <span>{MONTH_NAMES[c.month - 1]}</span>
                  <span className="text-ink-400">·</span>
                  <span className="text-clay-700">+{c.variance_pct}% acima do orçado</span>
                  <span className="text-ink-400">·</span>
                  <span>{formatBRL(Number(c.actual))} (orçado {formatBRL(Number(c.budgeted))})</span>
                </div>
              ))}
            </div>
          </div>
        )
      })()}
    </div>
  )
}

function KPI({
  label, value, hint, tone,
}: {
  label: string
  value: string
  hint?: string
  tone?: 'primary' | 'success' | 'attention' | 'alert'
}) {
  const cls = tone === 'success' ? 'text-sage-700' :
              tone === 'attention' ? 'text-clay-500' :
              tone === 'alert' ? 'text-clay-700' :
              tone === 'primary' ? 'text-ink-700' :
                                    'text-ink-700'
  return (
    <div className="card-luxury p-4">
      <div className="text-[11px] uppercase tracking-wider text-ink-400">{label}</div>
      <div className={cn('font-display text-3xl mt-1', cls)}>{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
    </div>
  )
}
