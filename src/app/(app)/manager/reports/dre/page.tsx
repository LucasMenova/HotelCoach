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
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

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
  ota:       { label: 'OTAs',         cls: 'bg-clay-50 border-clay-200 text-clay-700' },
  walk_in:   { label: 'Walk-in',      cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  corporate: { label: 'Corporate',    cls: 'bg-ink-50 border-ink-200 text-ink-600' },
}

const SEGMENT_LABEL: Record<string, { label: string; icon: React.ReactNode; color: string }> = {
  vip:      { label: 'VIPs',          icon: <Crown size={11} strokeWidth={1.5} />,    color: '#CC8B62' },
  frequent: { label: 'Frequentes',    icon: <Sparkles size={11} strokeWidth={1.5} />, color: '#3E5435' },
  regular:  { label: 'Regulares',     icon: <Users size={11} strokeWidth={1.5} />,    color: '#1C1C17' },
  dormant:  { label: 'Dormentes',     icon: <Moon size={11} strokeWidth={1.5} />,     color: '#999' },
  new:      { label: 'Novos',         icon: <UserPlus size={11} strokeWidth={1.5} />, color: '#a39481' },
}

function formatBRL(v: number): string {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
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
    if (authLoading || !currentUser || !propertyId) return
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
  }, [propertyId, authLoading, currentUser, range, year])

  usePageBootstrap(load, setLoading)

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="DRE / P&L" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <Link href="/manager/reports"
              className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-700 mb-2">
              <ArrowLeft size={14} strokeWidth={1.5} /> Reports
            </Link>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              DRE & P&L
            </h1>
            <p className="text-sm text-ink-400">
              Demonstrativo de Resultado, P&L mensal e breakdowns por canal e segmento.
            </p>
          </div>
          <select className="input !w-auto" value={preset} onChange={e => setPreset(e.target.value)}>
            {PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-bone-100 rounded-xl p-1 overflow-x-auto">
          {([
            { id: 'dre',     label: 'DRE',           icon: <Receipt size={13} strokeWidth={1.5} /> },
            { id: 'pl',      label: 'P&L 12 meses',  icon: <BarChart3 size={13} strokeWidth={1.5} /> },
            { id: 'channel', label: 'Por canal',     icon: <Globe size={13} strokeWidth={1.5} /> },
            { id: 'segment', label: 'Por segmento',  icon: <Users size={13} strokeWidth={1.5} /> },
          ] as const).map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as Tab)}
              className={cn(
                'flex-shrink-0 flex-1 min-w-fit py-2 px-3 rounded-lg text-sm transition-all whitespace-nowrap inline-flex items-center justify-center gap-1.5',
                tab === t.id ? 'bg-white text-ink-700 shadow-sm font-medium' : 'text-ink-500 hover:text-ink-700'
              )}
            >
              {t.icon}{t.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : (
          <>
            {tab === 'dre' && dre && <DRETab dre={dre} />}
            {tab === 'pl'  && pl  && <PLTab pl={pl} year={year} setYear={setYear} />}
            {tab === 'channel' && bd && <ChannelTab bd={bd} />}
            {tab === 'segment' && bd && <SegmentTab bd={bd} />}
          </>
        )}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 1 — DRE
// ─────────────────────────────────────────────────────────────────

function DRETab({ dre }: { dre: DRE }) {
  return (
    <div className="space-y-5">
      {/* Hero KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="card-luxury p-4">
          <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-1 inline-flex items-center gap-1">
            <Wallet size={12} strokeWidth={1.5} /> Receita total
          </div>
          <div className="font-display text-3xl text-ink-700">{formatBRLshort(dre.revenue.total)}</div>
          <div className="text-[10px] text-ink-400 mt-1">{dre.revenue.room_pct}% diárias</div>
        </div>
        <div className="card-luxury p-4">
          <div className="text-[11px] uppercase tracking-wider text-clay-500 mb-1 inline-flex items-center gap-1">
            <Receipt size={12} strokeWidth={1.5} /> OPEX
          </div>
          <div className="font-display text-3xl text-ink-700">{formatBRLshort(dre.costs.opex_total)}</div>
          {dre.costs.capex_total > 0 && (
            <div className="text-[10px] text-ink-400 mt-1">+ CAPEX {formatBRLshort(dre.costs.capex_total)}</div>
          )}
        </div>
        <div className="card-luxury p-4">
          <div className="text-[11px] uppercase tracking-wider text-sage-600 mb-1 inline-flex items-center gap-1">
            <TrendingUp size={12} strokeWidth={1.5} /> Lucro bruto
          </div>
          <div className="font-display text-3xl text-sage-700">{formatBRLshort(dre.gross_profit)}</div>
          <div className="text-[10px] text-ink-400 mt-1">receita − OPEX</div>
        </div>
        <div className="card-luxury p-4">
          <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-1">Margem</div>
          <div className={cn(
            'font-display text-3xl',
            dre.margin_pct >= 50 ? 'text-sage-700' :
            dre.margin_pct >= 25 ? 'text-clay-500' :
                                    'text-clay-700'
          )}>{dre.margin_pct}%</div>
          <div className="text-[10px] text-ink-400 mt-1">
            {dre.margin_pct >= 50 ? 'excelente' : dre.margin_pct >= 25 ? 'razoável' : 'apertada'}
          </div>
        </div>
      </div>

      {/* Receita decomposta */}
      <div className="card-luxury p-5">
        <h2 className="font-display text-base text-ink-700 mb-4">Decomposição da receita</h2>
        <div className="space-y-2">
          <RevRow label="Diárias (room rate)"   value={dre.revenue.room}    total={dre.revenue.total} />
          <RevRow label="Extras"                value={dre.revenue.extras}  total={dre.revenue.total} />
          <RevRow label="Impostos cobrados"     value={dre.revenue.taxes}   total={dre.revenue.total} />
        </div>
        <div className="mt-4 pt-4 border-t border-bone-100 flex items-center justify-between">
          <span className="font-medium text-ink-700">Total</span>
          <span className="font-display text-xl text-ink-700">{formatBRL(dre.revenue.total)}</span>
        </div>
      </div>

      {/* Receita por canal */}
      <div className="card-luxury p-5">
        <h2 className="font-display text-base text-ink-700 mb-4">Origem da receita</h2>
        <div className="space-y-2">
          {dre.revenue.by_source.map(s => {
            const cfg = SOURCE_LABEL[s.source] ?? { label: s.source, cls: 'bg-bone-100 border-bone-200 text-ink-500' }
            return (
              <div key={s.source} className="flex items-center gap-3">
                <span className={cn('text-[10px] px-2 py-0.5 rounded-full border', cfg.cls)}>
                  {cfg.label}
                </span>
                <div className="flex-1">
                  <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
                    <div className="h-full bg-ink-700 rounded-full" style={{ width: `${s.pct}%` }} />
                  </div>
                </div>
                <span className="text-xs text-ink-500 w-16 text-right">{s.pct}%</span>
                <span className="text-sm font-medium text-ink-700 w-28 text-right">{formatBRLshort(s.revenue)}</span>
              </div>
            )
          })}
        </div>
      </div>

      {/* Top custos */}
      <div className="card-luxury p-5">
        <h2 className="font-display text-base text-ink-700 mb-4">Onde o dinheiro saiu (top {dre.costs.by_category.length})</h2>
        <div className="space-y-2">
          {dre.costs.by_category.map(c => (
            <div key={c.category} className="flex items-center gap-3">
              <span className="text-xs text-ink-700 capitalize w-32 truncate">{c.category}</span>
              <div className="flex-1">
                <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
                  <div className="h-full bg-clay-500 rounded-full" style={{ width: `${c.pct}%` }} />
                </div>
              </div>
              <span className="text-xs text-ink-500 w-16 text-right">{c.pct}%</span>
              <span className="text-sm font-medium text-ink-700 w-28 text-right">{formatBRL(c.total)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function RevRow({ label, value, total }: { label: string; value: number; total: number }) {
  const pct = total > 0 ? (value / total * 100) : 0
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-bone-100 last:border-0">
      <span className="text-sm text-ink-500">{label}</span>
      <div className="flex items-center gap-3">
        <span className="text-[10px] text-ink-400">{pct.toFixed(1)}%</span>
        <span className="text-sm font-medium text-ink-700 w-28 text-right">{formatBRL(value)}</span>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 2 — P&L 12 meses
// ─────────────────────────────────────────────────────────────────

function PLTab({ pl, year, setYear }: { pl: PLMonthly; year: number; setYear: (n: number) => void }) {
  const totals = useMemo(() => {
    return pl.months.reduce((acc, m) => ({
      revenue: acc.revenue + Number(m.revenue),
      opex:    acc.opex + Number(m.opex),
      profit:  acc.profit + Number(m.profit),
    }), { revenue: 0, opex: 0, profit: 0 })
  }, [pl.months])

  const margin = totals.revenue > 0 ? (totals.profit / totals.revenue * 100) : 0

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div className="text-sm text-ink-500">Ano corrente: <strong>{pl.year}</strong></div>
        <div className="flex items-center gap-1">
          {[year - 1, year, year + 1].map(y => (
            <button key={y} onClick={() => setYear(y)}
              className={cn('text-xs px-3 py-1 rounded-full border',
                y === year ? 'bg-ink-700 text-bone-50 border-ink-700' : 'border-bone-200 text-ink-500 hover:border-ink-300')}>
              {y}
            </button>
          ))}
        </div>
      </div>

      {/* Totals */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <KPI label="Receita anual"    value={formatBRLshort(totals.revenue)} />
        <KPI label="OPEX anual"       value={formatBRLshort(totals.opex)} tone="alert" />
        <KPI label="Lucro anual"      value={formatBRLshort(totals.profit)} tone="success" />
        <KPI label="Margem média"     value={`${margin.toFixed(1)}%`} />
      </div>

      {/* Chart */}
      <div className="card-luxury p-5">
        <h2 className="font-display text-base text-ink-700 mb-4">Receita vs Custos vs Lucro</h2>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={pl.months}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E8E0D4" vertical={false} />
              <XAxis dataKey="month_name" tick={{ fontSize: 11, fill: '#a39481' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: '#a39481' }} axisLine={false} tickLine={false}
                tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
              <Tooltip
                contentStyle={{ borderRadius: 8, border: '1px solid #E8E0D4', backgroundColor: '#FBF9F5', fontSize: 12 }}
                formatter={(v: number, name: string) => [formatBRL(v), name === 'revenue' ? 'Receita' : name === 'opex' ? 'OPEX' : 'Lucro']} />
              <Legend wrapperStyle={{ fontSize: 11 }}
                formatter={v => v === 'revenue' ? 'Receita' : v === 'opex' ? 'OPEX' : 'Lucro'} />
              <Bar dataKey="revenue" fill="#3E5435" radius={[4, 4, 0, 0]} />
              <Bar dataKey="opex"    fill="#CC8B62" radius={[4, 4, 0, 0]} />
              <Line type="monotone" dataKey="profit" stroke="#1C1C17" strokeWidth={2} dot={{ fill: '#1C1C17', r: 3 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Table */}
      <div className="card-luxury overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-bone-50 border-b border-bone-200">
            <tr>
              <th className="text-left px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Mês</th>
              <th className="text-right px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Receita</th>
              <th className="text-right px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">OPEX</th>
              <th className="text-right px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Lucro</th>
              <th className="text-right px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Margem</th>
            </tr>
          </thead>
          <tbody>
            {pl.months.map(m => (
              <tr key={m.month} className="border-b border-bone-100 last:border-0 hover:bg-bone-50">
                <td className="px-4 py-2 text-ink-700 capitalize">{m.month_name}</td>
                <td className="px-4 py-2 text-right text-ink-700 font-medium">{formatBRL(Number(m.revenue))}</td>
                <td className="px-4 py-2 text-right text-clay-700">{formatBRL(Number(m.opex))}</td>
                <td className={cn('px-4 py-2 text-right font-medium',
                  Number(m.profit) >= 0 ? 'text-sage-700' : 'text-clay-700')}>
                  {formatBRL(Number(m.profit))}
                </td>
                <td className="px-4 py-2 text-right text-ink-500">{m.margin_pct}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 3 — Por canal
// ─────────────────────────────────────────────────────────────────

function ChannelTab({ bd }: { bd: Breakdown }) {
  return (
    <div className="space-y-5">
      <div className="card-luxury p-4">
        <div className="text-[11px] uppercase tracking-wider text-ink-400">Receita total no período</div>
        <div className="font-display text-3xl text-ink-700">{formatBRLshort(bd.total_revenue)}</div>
      </div>

      <div className="card-luxury p-5">
        <h2 className="font-display text-base text-ink-700 mb-4">Mix por canal</h2>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={bd.by_source} layout="vertical" margin={{ left: 40 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E8E0D4" horizontal={false} />
              <XAxis type="number" tick={{ fontSize: 11, fill: '#a39481' }} axisLine={false} tickLine={false}
                tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
              <YAxis type="category" dataKey="source"
                tick={{ fontSize: 11, fill: '#a39481' }} axisLine={false} tickLine={false}
                tickFormatter={v => SOURCE_LABEL[v]?.label ?? v} />
              <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #E8E0D4', backgroundColor: '#FBF9F5', fontSize: 12 }}
                formatter={(v: number) => formatBRL(v)} />
              <Bar dataKey="revenue" fill="#3E5435" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card-luxury overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-bone-50 border-b border-bone-200">
            <tr>
              <th className="text-left px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Canal</th>
              <th className="text-right px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Reservas</th>
              <th className="text-right px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Receita</th>
              <th className="text-right px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Ticket médio</th>
              <th className="text-right px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">% mix</th>
            </tr>
          </thead>
          <tbody>
            {bd.by_source.map(s => {
              const cfg = SOURCE_LABEL[s.source] ?? { label: s.source, cls: 'bg-bone-100 border-bone-200 text-ink-500' }
              return (
                <tr key={`${s.source}-${s.subcategory ?? ''}`} className="border-b border-bone-100 last:border-0 hover:bg-bone-50">
                  <td className="px-4 py-2">
                    <span className={cn('text-[10px] px-2 py-0.5 rounded-full border', cfg.cls)}>{cfg.label}</span>
                    {s.subcategory && <span className="text-[10px] text-ink-400 ml-2">{s.subcategory}</span>}
                  </td>
                  <td className="px-4 py-2 text-right text-ink-700">{s.reservations}</td>
                  <td className="px-4 py-2 text-right text-ink-700 font-medium">{formatBRL(s.revenue)}</td>
                  <td className="px-4 py-2 text-right text-ink-500">{formatBRL(s.avg_ticket)}</td>
                  <td className="px-4 py-2 text-right text-ink-500">{s.pct}%</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tab 4 — Por segmento + DoW
// ─────────────────────────────────────────────────────────────────

function SegmentTab({ bd }: { bd: Breakdown }) {
  return (
    <div className="space-y-5">
      {/* Segmento */}
      <div>
        <h2 className="font-display text-base text-ink-700 mb-3">Receita por segmento de hóspede</h2>
        <div className="card-luxury p-5">
          <div className="space-y-3">
            {bd.by_segment.map(s => {
              const cfg = SEGMENT_LABEL[s.segment] ?? { label: s.segment, icon: <Users size={11} strokeWidth={1.5} />, color: '#999' }
              return (
                <div key={s.segment}>
                  <div className="flex items-center justify-between text-sm mb-1.5">
                    <div className="inline-flex items-center gap-2">
                      <span style={{ color: cfg.color }}>{cfg.icon}</span>
                      <span className="font-medium text-ink-700">{cfg.label}</span>
                      <span className="text-[11px] text-ink-400">({s.reservations} reservas)</span>
                    </div>
                    <div className="inline-flex items-center gap-3">
                      <span className="text-[11px] text-ink-400">{s.pct}%</span>
                      <span className="font-medium text-ink-700">{formatBRL(s.revenue)}</span>
                    </div>
                  </div>
                  <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${s.pct}%`, backgroundColor: cfg.color }} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Por dia da semana */}
      <div>
        <h2 className="font-display text-base text-ink-700 mb-3">Receita por dia da semana</h2>
        <div className="card-luxury p-5">
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bd.by_dow}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8E0D4" vertical={false} />
                <XAxis dataKey="dow_name" tick={{ fontSize: 11, fill: '#a39481' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#a39481' }} axisLine={false} tickLine={false}
                  tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #E8E0D4', backgroundColor: '#FBF9F5', fontSize: 12 }}
                  formatter={(v: number, name: string) => [formatBRL(v), name === 'revenue' ? 'Receita' : 'Ticket médio']} />
                <Bar dataKey="revenue" fill="#3E5435" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 pt-3 border-t border-bone-100 grid grid-cols-7 gap-2 text-center">
            {bd.by_dow.map(d => (
              <div key={d.dow}>
                <div className="text-[10px] uppercase tracking-wider text-ink-400">{d.dow_name}</div>
                <div className="text-xs text-ink-700 font-medium mt-0.5">{d.reservations}</div>
                <div className="text-[10px] text-ink-400">reservas</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function KPI({ label, value, tone }: { label: string; value: string; tone?: 'success' | 'alert' }) {
  const cls = tone === 'success' ? 'text-sage-700' : tone === 'alert' ? 'text-clay-600' : 'text-ink-700'
  return (
    <div className="card-luxury p-4">
      <div className="text-[11px] uppercase tracking-wider text-ink-400">{label}</div>
      <div className={cn('font-display text-3xl mt-1', cls)}>{value}</div>
    </div>
  )
}
