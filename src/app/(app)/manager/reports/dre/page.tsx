'use client'

/**
 * DRE / P&L — relatório financeiro estruturado.
 *
 * 4 abas:
 *   1. DRE (overview) — Receita / Custos / Lucro / Margem + breakdown
 *   2. P&L 12 meses — gráfico mensal do ano corrente
 *   3. Por canal — receita por source (direct/ota/walk_in/corporate)
 *   4. Por segmento — receita por VIP/frequente/regular/dormente + DoW
 *
 * Backend: report_dre, report_pl_monthly, report_revenue_breakdown
 * (migration 083).
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, ComposedChart, Legend,
} from 'recharts'
import {
  ArrowLeft, TrendingUp, TrendingDown, Wallet, Receipt, BarChart3,
  Globe, Users, Calendar, Crown, Sparkles, Moon, UserPlus,
  Download, FileText, ChevronDown,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { GlassTooltip, useGlassChart } from '../_components/chart-kit'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type DRE = {
  ok: boolean
  period: { start: string; end: string }
  revenue: {
    total: number; room: number; extras: number; taxes: number; room_pct: number
    by_source: Array<{ source: string; reservations: number; revenue: number; pct: number }>
  }
  costs: {
    opex_total: number; capex_total: number
    by_category: Array<{ category: string; total: number; count: number; pct: number }>
  }
  gross_profit: number
  margin_pct: number
}

type PLMonthly = {
  ok: boolean
  year: number
  months: Array<{ month: number; month_name: string; revenue: number; opex: number; profit: number; margin_pct: number }>
}

type Breakdown = {
  ok: boolean
  total_revenue: number
  by_source: Array<{ source: string; subcategory: string | null; reservations: number; revenue: number; avg_ticket: number; pct: number }>
  by_segment: Array<{ segment: string; reservations: number; revenue: number; pct: number }>
  by_dow: Array<{ dow: number; dow_name: string; reservations: number; revenue: number; avg_ticket: number }>
}

const SOURCE_LABEL: Record<string, { label: string; cls: string }> = {
  direct:    { label: 'Site direto',  cls: 'bg-sage-50 border-sage-200 text-sage-700' },
  ota:       { label: 'OTAs',         cls: 'bg-clay-50 border-clay-200 text-clay-600' },
  walk_in:   { label: 'Walk-in',      cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  corporate: { label: 'Corporativo',  cls: 'bg-bone-100 border-bone-300 text-ink-600' },
}

type SegmentTone = 'ember' | 'verdigris' | 'petroleo' | 'soft' | 'muted'

const SEGMENT_LABEL: Record<string, { label: string; icon: React.ReactNode; tone: SegmentTone }> = {
  vip:      { label: 'VIPs',          icon: <Crown size={11} strokeWidth={1.5} />,    tone: 'ember' },
  frequent: { label: 'Frequentes',    icon: <Sparkles size={11} strokeWidth={1.5} />, tone: 'verdigris' },
  regular:  { label: 'Regulares',     icon: <Users size={11} strokeWidth={1.5} />,    tone: 'petroleo' },
  dormant:  { label: 'Dormentes',     icon: <Moon size={11} strokeWidth={1.5} />,     tone: 'muted' },
  new:      { label: 'Novos',         icon: <UserPlus size={11} strokeWidth={1.5} />, tone: 'soft' },
}

function formatBRL(v: number): string {
  return v.toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function formatBRLshort(v: number): string {
  if (Math.abs(v) >= 1000000) return `R$ ${(v / 1000000).toFixed(1)}M`
  if (Math.abs(v) >= 1000)    return `R$ ${(v / 1000).toFixed(1)}k`
  return formatBRL(v)
}
function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

type Tab = 'dre' | 'pl' | 'channel' | 'segment'

const PRESETS: { id: string; label: string; rangeFn: () => { start: Date; end: Date } }[] = [
  { id: 'last_30',  label: 'Últimos 30 dias', rangeFn: () => ({ start: new Date(Date.now() - 30 * 86400000), end: new Date() }) },
  { id: 'last_90',  label: 'Últimos 90 dias', rangeFn: () => ({ start: new Date(Date.now() - 90 * 86400000), end: new Date() }) },
  { id: 'mtd',      label: 'Este mês',        rangeFn: () => { const d = new Date(); return { start: new Date(d.getFullYear(), d.getMonth(), 1), end: d } } },
  { id: 'last_month', label: 'Mês passado',   rangeFn: () => { const d = new Date(); return { start: new Date(d.getFullYear(), d.getMonth() - 1, 1), end: new Date(d.getFullYear(), d.getMonth(), 0) } } },
  { id: 'ytd',      label: 'Ano corrente',    rangeFn: () => { const d = new Date(); return { start: new Date(d.getFullYear(), 0, 1), end: d } } },
]

export default function DREReportPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [tab, setTab] = useState<Tab>('dre')
  const [preset, setPreset] = useState<string>('last_90')
  const [year, setYear] = useState<number>(new Date().getFullYear())

  const range = useMemo(() => {
    const p = PRESETS.find(x => x.id === preset) ?? PRESETS[0]
    return p.rangeFn()
  }, [preset])

  const [loading, setLoading] = useState(true)
  const [dre, setDre] = useState<DRE | null>(null)
  const [pl, setPl] = useState<PLMonthly | null>(null)
  const [bd, setBd] = useState<Breakdown | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const start = ymd(range.start), end = ymd(range.end)
    const [dreRes, plRes, bdRes] = await Promise.all([
      supabase.rpc('report_dre', { p_property_id: propertyId, p_start_date: start, p_end_date: end }),
      supabase.rpc('report_pl_monthly', { p_property_id: propertyId, p_year: year }),
      supabase.rpc('report_revenue_breakdown', { p_property_id: propertyId, p_start_date: start, p_end_date: end }),
    ])
    if (!dreRes.error) setDre(dreRes.data as DRE)
    if (!plRes.error) setPl(plRes.data as PLMonthly)
    if (!bdRes.error) setBd(bdRes.data as Breakdown)
    setLoading(false)
  }, [propertyId, range, year])

  usePageBootstrap(load, setLoading)

  return (
    <div className="page-enter min-h-screen">
      <Header title="DRE / P&L" />
      <div className="mx-auto max-w-[1440px] px-5 md:px-10 lg:px-16 py-8 md:py-10 space-y-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <Reveal className="min-w-0 max-w-2xl">
            <Link href="/manager/reports"
              className="inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast mb-4">
              <ArrowLeft size={14} strokeWidth={1.5} /> Relatórios
            </Link>
            <p className="kicker mb-3">Receita · financeiro</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">
              DRE & P&L
            </h1>
            <p className="mt-2 text-sm text-ink-400">
              Demonstrativo de resultado, P&L mensal e receita por canal e segmento.
            </p>
          </Reveal>
          <div className="shrink-0">
            <label htmlFor="dre-preset" className="cc-label">Período</label>
            <select id="dre-preset" className="input !w-auto min-w-[180px]" value={preset} onChange={e => setPreset(e.target.value)}>
              {PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
        </div>

        {/* Abas */}
        <div role="tablist" aria-label="Seções" className="glass-subtle inline-flex gap-1 rounded-full p-1 overflow-x-auto max-w-full">
          {([
            { id: 'dre',     label: 'DRE',           icon: <Receipt size={13} strokeWidth={1.5} /> },
            { id: 'pl',      label: 'P&L 12 meses',  icon: <BarChart3 size={13} strokeWidth={1.5} /> },
            { id: 'channel', label: 'Por canal',     icon: <Globe size={13} strokeWidth={1.5} /> },
            { id: 'segment', label: 'Por segmento',  icon: <Users size={13} strokeWidth={1.5} /> },
          ] as const).map(t => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id as Tab)}
              className={cn(SEG_BTN, 'shrink-0 !text-sm !px-4', tab === t.id ? SEG_ON : SEG_OFF)}
            >
              {t.icon}{t.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="space-y-5" aria-busy="true" aria-live="polite">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map(i => (
                <div key={i} className="h-28 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
              ))}
            </div>
            <div className="h-72 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            <span className="sr-only">Carregando demonstrativo</span>
          </div>
        ) : (
          <Reveal key={tab} y={10}>
            {tab === 'dre' && (dre ? <DRETab dre={dre} /> : <NoData />)}
            {tab === 'pl'  && (pl  ? <PLTab pl={pl} year={year} setYear={setYear} /> : <NoData />)}
            {tab === 'channel' && (bd ? <ChannelTab bd={bd} /> : <NoData />)}
            {tab === 'segment' && (bd ? <SegmentTab bd={bd} /> : <NoData />)}
          </Reveal>
        )}
      </div>
    </div>
  )
}

const SEG_BTN = 'rounded-full px-3.5 py-1.5 text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh'
const SEG_ON = 'mh-nav-pill text-ink-700 font-medium'
const SEG_OFF = 'text-ink-400 hover:text-ink-700'
const TH = 'px-4 py-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400'

function NoData() {
  return (
    <div className="card-luxury">
      <EmptyState
        icon={<Receipt size={24} strokeWidth={1.5} />}
        title="Não foi possível montar o relatório."
        description="Tente outro período ou recarregue em um momento."
        meta="dre · sem dados"
      />
    </div>
  )
}

function Panel({
  kicker, title, meta, children, className,
}: {
  kicker?: string
  title: string
  meta?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('card-luxury p-5 md:p-6', className)}>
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

function Meter({ pct, className }: { pct: number; className: string }) {
  return (
    <div className="h-2 rounded-full bg-ink-700/[0.07] dark:bg-bone-100/10 overflow-hidden">
      <div className={cn('h-full rounded-full transition-[width] duration-mh-slow ease-mh', className)} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 1 — DRE
// ─────────────────────────────────────────────────────────────────

function DRETab({ dre }: { dre: DRE }) {
  const marginCls =
    dre.margin_pct >= 50 ? 'text-sage-600' :
    dre.margin_pct >= 25 ? 'text-clay-500' :
                           'text-status-alert'
  return (
    <div className="space-y-5">
      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="card-luxury p-4 md:p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="kicker">Receita total</span>
            <Wallet size={15} strokeWidth={1.5} className="text-ink-300" />
          </div>
          <div className="mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
            <CountUp value={dre.revenue.total} format={formatBRLshort} />
          </div>
          <div className="mono-label mt-2.5">{dre.revenue.room_pct}% diárias</div>
        </div>
        <div className="card-luxury p-4 md:p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="kicker">OPEX</span>
            <Receipt size={15} strokeWidth={1.5} className="text-clay-500" />
          </div>
          <div className="mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
            <CountUp value={dre.costs.opex_total} format={formatBRLshort} />
          </div>
          <div className="mono-label mt-2.5">
            {dre.costs.capex_total > 0 ? `+ capex ${formatBRLshort(dre.costs.capex_total)}` : 'sem capex'}
          </div>
        </div>
        <div className="card-luxury liquid-edge p-4 md:p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="kicker">Lucro bruto</span>
            <TrendingUp size={15} strokeWidth={1.5} className="text-sage-500" />
          </div>
          <div className={cn(
            'mt-3 font-display text-[32px] leading-none tracking-[-0.02em] tabular-nums',
            dre.gross_profit >= 0 ? 'text-sage-600' : 'text-status-alert',
          )}>
            <CountUp value={dre.gross_profit} format={formatBRLshort} />
          </div>
          <div className="mono-label mt-2.5">receita − opex</div>
        </div>
        <div className="card-luxury p-4 md:p-5">
          <span className="kicker">Margem</span>
          <div className={cn('mt-3 font-display text-[32px] leading-none tracking-[-0.02em] tabular-nums', marginCls)}>
            <CountUp value={dre.margin_pct} format={n => `${n.toFixed(1)}%`} />
          </div>
          <div className="mono-label mt-2.5">
            {dre.margin_pct >= 50 ? 'excelente' : dre.margin_pct >= 25 ? 'razoável' : 'apertada'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Receita decomposta */}
        <Panel kicker="Receita" title="Decomposição">
          <div>
            <RevRow label="Diárias"           value={dre.revenue.room}    total={dre.revenue.total} />
            <RevRow label="Extras"            value={dre.revenue.extras}  total={dre.revenue.total} />
            <RevRow label="Impostos cobrados" value={dre.revenue.taxes}   total={dre.revenue.total} />
          </div>
          <div className="mt-4 pt-4 border-t border-bone-200 flex items-baseline justify-between">
            <span className="kicker">Total</span>
            <span className="font-display text-2xl text-ink-700 tabular-nums">{formatBRL(dre.revenue.total)}</span>
          </div>
        </Panel>

        {/* Origem */}
        <Panel kicker="Distribuição" title="Origem da receita">
          {dre.revenue.by_source.length === 0 ? (
            <p className="mono-label">sem reservas no período</p>
          ) : (
            <ul className="space-y-3.5">
              {dre.revenue.by_source.map(s => {
                const cfg = SOURCE_LABEL[s.source] ?? { label: s.source, cls: 'bg-bone-100 border-bone-200 text-ink-500' }
                return (
                  <li key={s.source} className="flex items-center gap-3">
                    <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border w-24 text-center shrink-0 truncate', cfg.cls)}>
                      {cfg.label}
                    </span>
                    <div className="flex-1"><Meter pct={s.pct} className="bg-gradient-to-r from-sage-500 to-sage-400" /></div>
                    <span className="font-mono text-[11px] text-ink-400 w-12 text-right tabular-nums">{s.pct}%</span>
                    <span className="font-mono text-xs text-ink-700 w-24 text-right tabular-nums">{formatBRLshort(s.revenue)}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>
      </div>

      {/* Top custos */}
      <Panel kicker="Custos" title="Onde o dinheiro saiu" meta={`top ${dre.costs.by_category.length}`}>
        {dre.costs.by_category.length === 0 ? (
          <p className="mono-label">sem despesas no período</p>
        ) : (
          <ul className="space-y-3.5">
            {dre.costs.by_category.map(c => (
              <li key={c.category} className="flex items-center gap-3">
                <span className="text-xs text-ink-700 capitalize w-32 truncate shrink-0">{c.category}</span>
                <div className="flex-1"><Meter pct={c.pct} className="bg-gradient-to-r from-clay-500 to-clay-300" /></div>
                <span className="font-mono text-[11px] text-ink-400 w-12 text-right tabular-nums">{c.pct}%</span>
                <span className="font-mono text-xs text-ink-700 w-28 text-right tabular-nums">{formatBRL(c.total)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}

function RevRow({ label, value, total }: { label: string; value: number; total: number }) {
  const pct = total > 0 ? (value / total * 100) : 0
  return (
    <div className="flex items-center justify-between py-2.5 border-b border-bone-200 last:border-0">
      <span className="text-sm text-ink-500">{label}</span>
      <div className="flex items-center gap-3">
        <span className="font-mono text-[11px] text-ink-400 tabular-nums">{pct.toFixed(1)}%</span>
        <span className="font-mono text-sm text-ink-700 w-28 text-right tabular-nums">{formatBRL(value)}</span>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 2 — P&L 12 meses
// ─────────────────────────────────────────────────────────────────

function PLTab({ pl, year, setYear }: { pl: PLMonthly; year: number; setYear: (n: number) => void }) {
  const chart = useGlassChart()
  const { c } = chart
  const totals = useMemo(() => {
    return pl.months.reduce((acc, m) => ({
      revenue: acc.revenue + Number(m.revenue),
      opex:    acc.opex + Number(m.opex),
      profit:  acc.profit + Number(m.profit),
    }), { revenue: 0, opex: 0, profit: 0 })
  }, [pl.months])

  const margin = totals.revenue > 0 ? (totals.profit / totals.revenue * 100) : 0
  const seriesLabel = (v: string) => v === 'revenue' ? 'Receita' : v === 'opex' ? 'OPEX' : 'Lucro'

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <span className="mono-label">Ano exibido · {pl.year}</span>
        <div className="glass-subtle inline-flex items-center gap-1 rounded-full p-1">
          {[year - 1, year, year + 1].map(y => (
            <button key={y} onClick={() => setYear(y)} aria-pressed={y === year}
              className={cn(SEG_BTN, 'font-mono tabular-nums', y === year ? SEG_ON : SEG_OFF)}>
              {y}
            </button>
          ))}
        </div>
      </div>

      {/* Totais */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KPI label="Receita anual"    value={totals.revenue} format={formatBRLshort} />
        <KPI label="OPEX anual"       value={totals.opex} format={formatBRLshort} tone="attention" />
        <KPI label="Lucro anual"      value={totals.profit} format={formatBRLshort} tone="success" />
        <KPI label="Margem média"     value={margin} format={n => `${n.toFixed(1)}%`} />
      </div>

      {/* Gráfico */}
      <Panel kicker={`P&L ${pl.year}`} title="Receita, custos e lucro" meta="mensal">
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={pl.months} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <defs>
                <linearGradient id="mh-dre-rev" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={c.verdigris} stopOpacity={1} />
                  <stop offset="100%" stopColor={c.verdigris} stopOpacity={0.65} />
                </linearGradient>
                <linearGradient id="mh-dre-opex" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={c.ember} stopOpacity={0.95} />
                  <stop offset="100%" stopColor={c.ember} stopOpacity={0.6} />
                </linearGradient>
              </defs>
              <CartesianGrid {...chart.grid} />
              <XAxis dataKey="month_name" {...chart.axis} />
              <YAxis {...chart.axis} tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
              <Tooltip
                content={<GlassTooltip />}
                cursor={chart.barCursor}
                formatter={(v: number, name: string) => [formatBRL(v), seriesLabel(name)]} />
              <Legend {...chart.legend} formatter={(v: string) => chart.legendLabel(seriesLabel(v))} />
              <Bar dataKey="revenue" fill="url(#mh-dre-rev)" radius={[4, 4, 0, 0]} maxBarSize={22} />
              <Bar dataKey="opex"    fill="url(#mh-dre-opex)" radius={[4, 4, 0, 0]} maxBarSize={22} />
              <Line type="monotone" dataKey="profit" stroke={c.petroleo} strokeWidth={2}
                dot={{ fill: c.petroleo, r: 3, strokeWidth: 0 }}
                activeDot={{ r: 5, strokeWidth: 2, stroke: c.surface }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      {/* Tabela */}
      <div className="card-luxury overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-bone-200">
                <th className={cn(TH, 'text-left')}>Mês</th>
                <th className={cn(TH, 'text-right')}>Receita</th>
                <th className={cn(TH, 'text-right')}>OPEX</th>
                <th className={cn(TH, 'text-right')}>Lucro</th>
                <th className={cn(TH, 'text-right')}>Margem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-bone-200">
              {pl.months.map(m => (
                <tr key={m.month}>
                  <td className="px-4 py-2.5 text-ink-700 capitalize">{m.month_name}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-[13px] tabular-nums text-ink-700">{formatBRL(Number(m.revenue))}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-[13px] tabular-nums text-clay-600">{formatBRL(Number(m.opex))}</td>
                  <td className={cn('px-4 py-2.5 text-right font-mono text-[13px] tabular-nums font-medium',
                    Number(m.profit) >= 0 ? 'text-sage-700' : 'text-status-alert-text')}>
                    {formatBRL(Number(m.profit))}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-[13px] tabular-nums text-ink-400">{m.margin_pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 3 — Por canal
// ─────────────────────────────────────────────────────────────────

function ChannelTab({ bd }: { bd: Breakdown }) {
  const chart = useGlassChart()
  const { c } = chart
  return (
    <div className="space-y-5">
      <div className="card-luxury liquid-edge p-5 md:p-6 flex items-end justify-between gap-4 flex-wrap">
        <div>
          <div className="kicker">Receita total no período</div>
          <div className="mt-3 font-display text-[40px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
            <CountUp value={bd.total_revenue} format={formatBRLshort} />
          </div>
        </div>
        <span className="mono-label">{bd.by_source.length} origens</span>
      </div>

      <Panel kicker="Distribuição" title="Mix por canal">
        {bd.by_source.length === 0 ? (
          <p className="mono-label">sem reservas no período</p>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bd.by_source} layout="vertical" margin={{ top: 0, right: 12, left: 24, bottom: 0 }}>
                <defs>
                  <linearGradient id="mh-dre-mix" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor={c.verdigris} stopOpacity={0.7} />
                    <stop offset="100%" stopColor={c.verdigris} stopOpacity={1} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...chart.gridVertical} />
                <XAxis type="number" {...chart.axis} tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                <YAxis type="category" dataKey="source" {...chart.axis}
                  tickFormatter={v => SOURCE_LABEL[v]?.label ?? v} />
                <Tooltip
                  content={<GlassTooltip />}
                  cursor={chart.barCursor}
                  labelFormatter={(v: string) => SOURCE_LABEL[v]?.label ?? v}
                  formatter={(v: number) => [formatBRL(v), 'Receita']} />
                <Bar dataKey="revenue" fill="url(#mh-dre-mix)" radius={[0, 4, 4, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      <div className="card-luxury overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-bone-200">
                <th className={cn(TH, 'text-left')}>Canal</th>
                <th className={cn(TH, 'text-right')}>Reservas</th>
                <th className={cn(TH, 'text-right')}>Receita</th>
                <th className={cn(TH, 'text-right')}>Ticket médio</th>
                <th className={cn(TH, 'text-right')}>% mix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-bone-200">
              {bd.by_source.map(s => {
                const cfg = SOURCE_LABEL[s.source] ?? { label: s.source, cls: 'bg-bone-100 border-bone-200 text-ink-500' }
                return (
                  <tr key={`${s.source}-${s.subcategory ?? ''}`}>
                    <td className="px-4 py-2.5">
                      <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border', cfg.cls)}>{cfg.label}</span>
                      {s.subcategory && <span className="font-mono text-[10.5px] text-ink-400 ml-2">{s.subcategory}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[13px] tabular-nums text-ink-700">{s.reservations}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[13px] tabular-nums text-ink-700 font-medium">{formatBRL(s.revenue)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[13px] tabular-nums text-ink-500">{formatBRL(s.avg_ticket)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[13px] tabular-nums text-ink-400">{s.pct}%</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 4 — Por segmento + DoW
// ─────────────────────────────────────────────────────────────────

function SegmentTab({ bd }: { bd: Breakdown }) {
  const chart = useGlassChart()
  const { c } = chart
  const segColor = (tone: SegmentTone) =>
    tone === 'ember' ? c.ember :
    tone === 'verdigris' ? c.verdigris :
    tone === 'petroleo' ? c.petroleo :
    tone === 'soft' ? c.series[2] :
    c.marfim

  return (
    <div className="space-y-5">
      {/* Segmento */}
      <Panel kicker="Hóspedes" title="Receita por segmento">
        {bd.by_segment.length === 0 ? (
          <p className="mono-label">sem segmentos no período</p>
        ) : (
          <ul className="space-y-4">
            {bd.by_segment.map(s => {
              const cfg = SEGMENT_LABEL[s.segment] ?? { label: s.segment, icon: <Users size={11} strokeWidth={1.5} />, tone: 'muted' as const }
              const color = segColor(cfg.tone)
              return (
                <li key={s.segment}>
                  <div className="flex items-center justify-between text-sm mb-1.5 gap-3">
                    <div className="inline-flex items-center gap-2 min-w-0">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-bone-200 bg-bone-100 text-ink-500 shrink-0">{cfg.icon}</span>
                      <span className="font-medium text-ink-700 truncate">{cfg.label}</span>
                      <span className="font-mono text-[11px] text-ink-400 shrink-0">{s.reservations} reservas</span>
                    </div>
                    <div className="inline-flex items-center gap-3 shrink-0">
                      <span className="font-mono text-[11px] text-ink-400 tabular-nums">{s.pct}%</span>
                      <span className="font-mono text-sm text-ink-700 tabular-nums">{formatBRL(s.revenue)}</span>
                    </div>
                  </div>
                  <div className="h-2 rounded-full bg-ink-700/[0.07] dark:bg-bone-100/10 overflow-hidden">
                    <div className="h-full rounded-full transition-[width] duration-mh-slow ease-mh" style={{ width: `${s.pct}%`, backgroundColor: color }} />
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>

      {/* Por dia da semana */}
      <Panel kicker="Calendário" title="Receita por dia da semana">
        {bd.by_dow.length === 0 ? (
          <p className="mono-label">sem reservas no período</p>
        ) : (
          <>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={bd.by_dow} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="mh-dre-dow" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={c.verdigris} stopOpacity={1} />
                      <stop offset="100%" stopColor={c.verdigris} stopOpacity={0.6} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid {...chart.grid} />
                  <XAxis dataKey="dow_name" {...chart.axis} />
                  <YAxis {...chart.axis} tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                  <Tooltip
                    content={<GlassTooltip />}
                    cursor={chart.barCursor}
                    formatter={(v: number, name: string) => [formatBRL(v), name === 'revenue' ? 'Receita' : 'Ticket médio']} />
                  <Bar dataKey="revenue" fill="url(#mh-dre-dow)" radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-4 pt-4 border-t border-bone-200 grid grid-cols-7 gap-2 text-center">
              {bd.by_dow.map(d => (
                <div key={d.dow}>
                  <div className="mono-label !text-[10px]">{d.dow_name}</div>
                  <div className="font-display text-lg leading-tight text-ink-700 tabular-nums mt-0.5">{d.reservations}</div>
                  <div className="font-mono text-[10px] text-ink-400">reservas</div>
                </div>
              ))}
            </div>
          </>
        )}
      </Panel>
    </div>
  )
}

function KPI({ label, value, format, tone }: { label: string; value: number; format: (n: number) => string; tone?: 'success' | 'attention' }) {
  const cls = tone === 'success' ? 'text-sage-600' : tone === 'attention' ? 'text-clay-500' : 'text-ink-700'
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="kicker">{label}</div>
      <div className={cn('mt-3 font-display text-[32px] leading-none tracking-[-0.02em] tabular-nums', cls)}>
        <CountUp value={value} format={format} />
      </div>
    </div>
  )
}
