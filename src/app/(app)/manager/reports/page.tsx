'use client'

/**
 * Reports center — relatórios consolidados pra gerente.
 *
 * Tabs:
 *   · Performance — KPIs do mês (receita, ocupação, ADR, RevPAR) + trend
 *   · Ocupação    — OCC/ADR/RevPAR diário, por categoria de quarto
 *   · Receita     — por canal (Booking, Direto, etc), por origem
 *   · Despesas    — por categoria, top fornecedores, vs orçamento
 *   · Hóspedes    — top 10 (volume + receita), frequência
 *   · Operacional — checklists, tickets, MTTR
 *
 * Filtro de período: Hoje / 7d / 30d / Mês atual / Custom.
 * Exportação: CSV + PDF (jsPDF).
 *
 * Sprint 14 · DOMUS pattern liquid glass · usa RPCs analytics_* existentes.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  TrendingDown, TrendingUp, CheckCircle2, Wrench, Package, Users,
  Calendar, Download, FileText, BedDouble, DollarSign, Layers,
  BarChart3, Activity, ChevronDown, FileSpreadsheet, Receipt,
} from 'lucide-react'
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, AreaChart, Area, PieChart, Pie, Cell, Legend } from 'recharts'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { useChartColors } from '@/lib/useChartColors'
import { formatCurrency, getBcpLocaleNow } from '@/lib/utils'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

type PeriodOption = 'today' | '7d' | '30d' | 'mtd' | 'ytd' | 'custom'
type ReportTab = 'performance' | 'occupancy' | 'revenue' | 'expenses' | 'guests' | 'operational'

type RevparAdrRow = { date: string; rooms_sold: number; rooms_available: number; revenue: number; adr: number; revpar: number; occ_pct: number }
type ChannelRow = { channel: string; count: number; revenue: number; pct: number }
type SourceRow = { category: string; count: number; revenue: number; commission: number; net_revenue: number; pct_of_total: number }
type TopGuestRow = { guest_id: string; guest_name: string; stays: number; total_revenue: number; last_stay: string }

function fmtPct(n: number): string { return `${n.toFixed(1)}%` }
function fmtBRL0(n: number): string { return Number(n).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }) }
function fmtBRL(n: number): string { return Number(n).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 }) }

function periodToRange(opt: PeriodOption, custom?: { from: string; to: string }): { from: string; to: string; label: string } {
  const today = new Date()
  const ymd = (d: Date) => d.toISOString().slice(0, 10)
  switch (opt) {
    case 'today': return { from: ymd(today), to: ymd(today), label: 'Hoje' }
    case '7d': {
      const from = new Date(today); from.setDate(from.getDate() - 6)
      return { from: ymd(from), to: ymd(today), label: 'Últimos 7 dias' }
    }
    case '30d': {
      const from = new Date(today); from.setDate(from.getDate() - 29)
      return { from: ymd(from), to: ymd(today), label: 'Últimos 30 dias' }
    }
    case 'mtd': {
      const from = new Date(today.getFullYear(), today.getMonth(), 1)
      return { from: ymd(from), to: ymd(today), label: 'Mês atual' }
    }
    case 'ytd': {
      const from = new Date(today.getFullYear(), 0, 1)
      return { from: ymd(from), to: ymd(today), label: 'Ano até hoje' }
    }
    case 'custom':
      return { from: custom?.from ?? ymd(today), to: custom?.to ?? ymd(today), label: 'Período custom' }
  }
}

const PERIOD_LABEL: Record<PeriodOption, string> = {
  today: 'Hoje',
  '7d': '7 dias',
  '30d': '30 dias',
  mtd: 'Mês atual',
  ytd: 'Ano',
  custom: 'Custom',
}

const TAB_DEFS: { id: ReportTab; label: string; icon: typeof BarChart3 }[] = [
  { id: 'performance', label: 'Performance', icon: BarChart3 },
  { id: 'occupancy',   label: 'Ocupação',    icon: BedDouble },
  { id: 'revenue',     label: 'Receita',     icon: DollarSign },
  { id: 'expenses',    label: 'Despesas',    icon: TrendingDown },
  { id: 'guests',      label: 'Hóspedes',    icon: Users },
  { id: 'operational', label: 'Operacional', icon: Activity },
]

export default function ReportsPage() {
  const { t } = useTheme()
  // Dados reais (substituem useData() mock — refatoração 2026-05-04)
  const [tickets, setTickets] = useState<Array<{ id: string; status: string; priority: string }>>([])
  const [checklistExecutions, setChecklistExecutions] = useState<Array<{ id: string; status: string; completion_percentage: number }>>([])
  const [monthlyBudgetData, setMonthlyBudgetData] = useState<{ categories: Array<{ category: string; budgeted: number; spent: number }> } | null>(null)
  const [monthlyTrendData, setMonthlyTrendData] = useState<Array<{ month: string; value: number }>>([])
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id
  const chartColors = useChartColors()

  const [period, setPeriod] = useState<PeriodOption>('30d')
  const [customRange, setCustomRange] = useState({ from: '', to: '' })
  const [tab, setTab] = useState<ReportTab>('performance')
  const [exportOpen, setExportOpen] = useState(false)

  const range = useMemo(() => periodToRange(period, customRange), [period, customRange])

  // Server-side analytics
  const [occupancyHistory, setOccupancyHistory] = useState<RevparAdrRow[]>([])
  const [revenueByChannel, setRevenueByChannel] = useState<ChannelRow[]>([])
  const [sourceBreakdown, setSourceBreakdown] = useState<SourceRow[]>([])
  const [topGuests, setTopGuests] = useState<TopGuestRow[]>([])
  const [aggregateRevpar, setAggregateRevpar] = useState<{ adr: number; revpar: number; occ: number; revenue: number } | null>(null)
  const [expensesByCategory, setExpensesByCategory] = useState<{ category: string; spent: number; budgeted: number }[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    // ATENÇÃO: nomes dos params variam entre RPCs (debt do schema):
    //   analytics_revpar_adr        → p_start_date / p_end_date
    //   analytics_revenue_by_channel → p_start_date / p_end_date
    //   analytics_source_breakdown   → p_date_from / p_date_to
    //   analytics_top_guests         → p_limit (sem range)
    //   analytics_revenue_daily_metrics → p_start_date / p_end_date (mig 061)
    const [dailyRes, channelRes, sourceRes, topGuestsRes, aggRes] = await Promise.all([
      supabase.rpc('analytics_revenue_daily_metrics', {
        p_property_id: propertyId,
        p_start_date: range.from,
        p_end_date: range.to,
      }),
      supabase.rpc('analytics_revenue_by_channel', {
        p_property_id: propertyId,
        p_start_date: range.from,
        p_end_date: range.to,
      }),
      supabase.rpc('analytics_source_breakdown', {
        p_property_id: propertyId,
        p_date_from: range.from,
        p_date_to: range.to,
      }),
      supabase.rpc('analytics_top_guests', {
        p_property_id: propertyId,
        p_limit: 10,
      }),
      supabase.rpc('analytics_revpar_adr', {
        p_property_id: propertyId,
        p_start_date: range.from,
        p_end_date: range.to,
      }),
    ])

    // Daily metrics — array direto
    const daily = Array.isArray(dailyRes.data) ? dailyRes.data as RevparAdrRow[] : []
    setOccupancyHistory(daily)

    // Channel — array direto (ou {ok:false} em forbidden)
    setRevenueByChannel(Array.isArray(channelRes.data) ? channelRes.data as ChannelRow[] : [])

    // Source breakdown — { ok, by_category: [], by_channel: [] }
    const srcData = sourceRes.data as { ok?: boolean; by_category?: SourceRow[] } | null
    setSourceBreakdown(srcData?.by_category ?? [])

    // Top guests — array direto
    setTopGuests(Array.isArray(topGuestsRes.data) ? topGuestsRes.data as TopGuestRow[] : [])

    // Aggregate revpar — { ok, total_revenue, adr, revpar, occupancy_pct }
    const agg = aggRes.data as { ok?: boolean; adr?: number; revpar?: number; occupancy_pct?: number; total_revenue?: number } | null
    if (agg && agg.ok !== false) {
      setAggregateRevpar({
        adr: Number(agg.adr ?? 0),
        revpar: Number(agg.revpar ?? 0),
        occ: Number(agg.occupancy_pct ?? 0),
        revenue: Number(agg.total_revenue ?? 0),
      })
    } else {
      setAggregateRevpar(null)
    }

    // Expenses reais do banco (filtradas pelo range) agregadas por categoria
    const expensesRes = await supabase
      .from('expenses')
      .select('category, amount, status')
      .eq('property_id', propertyId)
      .gte('date', range.from)
      .lte('date', range.to)
      .in('status', ['approved', 'pending'])

    const expenseRows = (expensesRes.data as { category: string; amount: number }[]) ?? []
    const realizadoMap = new Map<string, number>()
    expenseRows.forEach(e => {
      realizadoMap.set(e.category, (realizadoMap.get(e.category) ?? 0) + Number(e.amount))
    })

    // Mescla com orçamento (mock data via useData) — pega categorias do
    // monthly budget (orçado) + categorias só do realizado (despesa nova).
    const budgetCategories = (monthlyBudgetData?.categories ?? []) as { category: string; budgeted: number; spent: number }[]
    const allCategoryKeys = new Set<string>([
      ...budgetCategories.map(c => c.category),
      ...Array.from(realizadoMap.keys()),
    ])
    const merged = Array.from(allCategoryKeys).map(category => {
      const budgetItem = budgetCategories.find(c => c.category.toLowerCase() === category.toLowerCase())
      return {
        category,
        spent: realizadoMap.get(category) ?? 0,
        budgeted: Number(budgetItem?.budgeted ?? 0),
      }
    }).sort((a, b) => b.spent - a.spent)
    setExpensesByCategory(merged)

    // Tickets reais
    const ticketsRes = await supabase
      .from('maintenance_tickets')
      .select('id, status, priority')
      .eq('property_id', propertyId)
      .gte('created_at', range.from)
      .lte('created_at', range.to)
    setTickets((ticketsRes.data ?? []) as any)

    // Checklists reais
    const clRes = await supabase
      .from('checklist_executions')
      .select('id, status, completion_percentage')
      .eq('property_id', propertyId)
      .gte('created_at', range.from)
      .lte('created_at', range.to)
    setChecklistExecutions((clRes.data ?? []) as any)

    // Monthly budget (mês corrente)
    const now = new Date()
    const budgetRes = await supabase
      .from('monthly_budgets')
      .select('*')
      .eq('property_id', propertyId)
      .eq('year', now.getFullYear())
      .eq('month', now.getMonth() + 1)
      .maybeSingle()
    if (budgetRes.data) {
      // monthly_budgets é apenas total; categories vêm do agregado por
      // categoria de expenses (já calculado em `merged` acima). Pra
      // manter compat com componentes que esperam .categories,
      // expomos o array `merged` aqui.
      setMonthlyBudgetData({ categories: merged })
    } else {
      setMonthlyBudgetData(null)
    }

    // Monthly trend (12 meses · ocupação) via analytics_revpar_adr por mês
    const trend: { month: string; value: number }[] = []
    for (let i = 11; i >= 0; i--) {
      const d = new Date()
      d.setMonth(d.getMonth() - i)
      const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10)
      const monthEnd = new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10)
      const res = await supabase.rpc('analytics_revpar_adr', {
        p_property_id: propertyId,
        p_start_date: monthStart,
        p_end_date: monthEnd,
      })
      const row = res.data as { occupancy_pct?: number; ok?: boolean } | null
      trend.push({
        month: d.toLocaleDateString(getBcpLocaleNow(), { month: 'short' }).replace('.', ''),
        value: Number(row?.occupancy_pct ?? 0),
      })
    }
    setMonthlyTrendData(trend)

    setLoading(false)
  }, [propertyId, range.from, range.to])

  usePageBootstrap(load, setLoading)

  // ─── Export ──────────────────────────────────────────────────────
  const exportCSV = (rows: Record<string, unknown>[], filename: string) => {
    if (rows.length === 0) { toast.error('Sem dados pra exportar'); return }
    const headers = Object.keys(rows[0])
    const csv = [
      headers.join(','),
      ...rows.map(r => headers.map(h => {
        const v = r[h]
        if (v == null) return ''
        const s = String(v).replace(/"/g, '""')
        return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s}"` : s
      }).join(',')),
    ].join('\n')
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${filename}_${range.from}_${range.to}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('CSV baixado')
  }

  const exportPDF = async () => {
    const { default: jsPDF } = await import('jspdf')
    const autoTable = (await import('jspdf-autotable')).default
    const doc = new jsPDF()
    const propName = currentProperty?.name ?? 'Hotel'

    // Header
    doc.setFontSize(18)
    doc.setTextColor(28, 28, 23)
    doc.text(`Relatório · ${propName}`, 14, 18)
    doc.setFontSize(10)
    doc.setTextColor(110, 106, 94)
    doc.text(`Período: ${range.label} (${range.from} → ${range.to})`, 14, 25)
    doc.text(`Gerado em: ${new Date().toLocaleString(getBcpLocaleNow())}`, 14, 30)

    let y = 40

    // KPIs
    if (aggregateRevpar) {
      doc.setFontSize(13)
      doc.setTextColor(28, 28, 23)
      doc.text('Indicadores chave', 14, y); y += 6
      autoTable(doc, {
        startY: y, theme: 'plain',
        body: [
          ['Receita do período', fmtBRL(aggregateRevpar.revenue)],
          ['Ocupação média', fmtPct(aggregateRevpar.occ)],
          ['ADR', fmtBRL(aggregateRevpar.adr)],
          ['RevPAR', fmtBRL(aggregateRevpar.revpar)],
        ],
        styles: { fontSize: 10, cellPadding: 2 },
        columnStyles: { 0: { cellWidth: 60 }, 1: { cellWidth: 60, halign: 'right', fontStyle: 'bold' } },
      })
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10
    }

    // Channel
    if (revenueByChannel.length > 0) {
      doc.setFontSize(13)
      doc.setTextColor(28, 28, 23)
      doc.text('Receita por canal', 14, y); y += 4
      autoTable(doc, {
        startY: y,
        head: [['Canal', 'Reservas', 'Receita', '% do total']],
        body: revenueByChannel.map(r => [
          r.channel, String(r.count), fmtBRL(r.revenue), fmtPct(r.pct ?? 0),
        ]),
        styles: { fontSize: 9 },
        headStyles: { fillColor: [28, 28, 23], textColor: [251, 249, 245] },
      })
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10
    }

    // Top guests
    if (topGuests.length > 0) {
      if (y > 240) { doc.addPage(); y = 18 }
      doc.setFontSize(13)
      doc.setTextColor(28, 28, 23)
      doc.text('Top hóspedes', 14, y); y += 4
      autoTable(doc, {
        startY: y,
        head: [['Hóspede', 'Estadias', 'Receita acumulada', 'Última estadia']],
        body: topGuests.map(g => [
          g.guest_name, String(g.stays), fmtBRL(g.total_revenue),
          g.last_stay ? new Date(g.last_stay).toLocaleDateString(getBcpLocaleNow()) : '—',
        ]),
        styles: { fontSize: 9 },
        headStyles: { fillColor: [28, 28, 23], textColor: [251, 249, 245] },
      })
    }

    // Footer
    const pages = doc.getNumberOfPages()
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i)
      doc.setFontSize(8)
      doc.setTextColor(110, 106, 94)
      doc.text(`Mobius Hotel · Hospitality OS · ${propName}`, 14, doc.internal.pageSize.height - 10)
      doc.text(`${i}/${pages}`, doc.internal.pageSize.width - 20, doc.internal.pageSize.height - 10)
    }

    doc.save(`relatorio_${propName.replace(/\s+/g, '_').toLowerCase()}_${range.from}_${range.to}.pdf`)
    toast.success('PDF baixado')
  }

  // ─── Render ──────────────────────────────────────────────────────
  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Relatórios" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 py-6 space-y-5">

        {/* Header com filtros + export */}
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Relatórios</h1>
            <p className="text-sm text-ink-500 mt-1">
              {range.label} · {new Date(range.from + 'T00:00').toLocaleDateString(getBcpLocaleNow())} → {new Date(range.to + 'T00:00').toLocaleDateString(getBcpLocaleNow())}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <Link href="/manager/reports/dre"
                className="text-xs px-3 py-1.5 rounded-full border border-ink-700 bg-ink-700 text-bone-50 hover:bg-ink-800 inline-flex items-center gap-1.5">
                <Receipt size={12} strokeWidth={1.5} />
                DRE / P&L
              </Link>
              <Link href="/manager/reports/analytics"
                className="text-xs px-3 py-1.5 rounded-full border border-bone-200 text-ink-500 hover:border-ink-300 inline-flex items-center gap-1.5">
                Analíticos
              </Link>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {/* Period chips */}
            <div className="card-glass p-1 inline-flex gap-1">
              {(['today', '7d', '30d', 'mtd', 'ytd', 'custom'] as PeriodOption[]).map(p => (
                <button
                  key={p}
                  onClick={() => setPeriod(p)}
                  className={cn(
                    'px-3 py-1 rounded-full text-xs whitespace-nowrap transition',
                    period === p
                      ? 'bg-ink-700 text-bone-50'
                      : 'text-ink-500 hover:bg-bone-100/60',
                  )}
                >
                  {PERIOD_LABEL[p]}
                </button>
              ))}
            </div>

            {/* Custom range inputs (visíveis quando period='custom') */}
            {period === 'custom' && (
              <div className="card-glass p-2 inline-flex gap-2 items-center">
                <input
                  type="date" value={customRange.from}
                  onChange={e => setCustomRange({ ...customRange, from: e.target.value })}
                  className="input !py-1 !text-xs !w-36"
                />
                <span className="text-xs text-ink-400">até</span>
                <input
                  type="date" value={customRange.to}
                  onChange={e => setCustomRange({ ...customRange, to: e.target.value })}
                  className="input !py-1 !text-xs !w-36"
                />
              </div>
            )}

            {/* Export dropdown */}
            <div className="relative">
              <button
                onClick={() => setExportOpen(o => !o)}
                className="cc-btn-primary !px-3 !py-1.5 !text-xs inline-flex items-center gap-1.5"
              >
                <Download size={12} strokeWidth={1.5} />
                Exportar
                <ChevronDown size={11} strokeWidth={1.5} className={cn('transition-transform', exportOpen && 'rotate-180')} />
              </button>
              {exportOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setExportOpen(false)} />
                  <div className="absolute right-0 top-full mt-1 z-50 card-glass p-1 min-w-[180px] shadow-luxury">
                    <button
                      onClick={() => { setExportOpen(false); exportPDF() }}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-bone-100/60 text-sm text-ink-700 inline-flex items-center gap-2"
                    >
                      <FileText size={14} strokeWidth={1.5} className="text-clay-600" />
                      Resumo executivo (PDF)
                    </button>
                    <button
                      onClick={() => {
                        setExportOpen(false)
                        const data: Record<string, unknown>[] =
                          tab === 'occupancy' ? occupancyHistory as unknown as Record<string, unknown>[] :
                          tab === 'revenue' ? revenueByChannel as unknown as Record<string, unknown>[] :
                          tab === 'guests' ? topGuests as unknown as Record<string, unknown>[] :
                          tab === 'expenses' ? expensesByCategory as unknown as Record<string, unknown>[] :
                          occupancyHistory as unknown as Record<string, unknown>[]
                        exportCSV(data, `${tab}`)
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-bone-100/60 text-sm text-ink-700 inline-flex items-center gap-2"
                    >
                      <FileSpreadsheet size={14} strokeWidth={1.5} className="text-sage-700" />
                      Tabela atual (CSV)
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* KPI cards (sempre visíveis) */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiBig
            icon={<DollarSign size={14} strokeWidth={1.5} />}
            label="Receita"
            value={loading ? '—' : fmtBRL0(aggregateRevpar?.revenue ?? 0)}
            tone="ink"
          />
          <KpiBig
            icon={<BedDouble size={14} strokeWidth={1.5} />}
            label="Ocupação"
            value={loading ? '—' : fmtPct(aggregateRevpar?.occ ?? 0)}
            tone={aggregateRevpar && aggregateRevpar.occ > 70 ? 'sage' : aggregateRevpar && aggregateRevpar.occ < 40 ? 'alert' : 'attention'}
          />
          <KpiBig
            icon={<TrendingUp size={14} strokeWidth={1.5} />}
            label="ADR"
            value={loading ? '—' : fmtBRL0(aggregateRevpar?.adr ?? 0)}
            tone="ink"
          />
          <KpiBig
            icon={<Layers size={14} strokeWidth={1.5} />}
            label="RevPAR"
            value={loading ? '—' : fmtBRL0(aggregateRevpar?.revpar ?? 0)}
            tone="sage"
          />
        </div>

        {/* Tabs */}
        <div className="card-glass p-1 inline-flex gap-1 overflow-x-auto">
          {TAB_DEFS.map(td => {
            const Icon = td.icon
            return (
              <button
                key={td.id}
                onClick={() => setTab(td.id)}
                className={cn(
                  'flex-shrink-0 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm transition whitespace-nowrap',
                  tab === td.id ? 'bg-ink-700 text-bone-50 shadow-sm' : 'text-ink-600 hover:bg-bone-100/60',
                )}
              >
                <Icon size={14} strokeWidth={1.5} />
                <span>{td.label}</span>
              </button>
            )
          })}
        </div>

        {/* Conteúdo das tabs */}
        {tab === 'performance' && (
          <PerformanceTab
            occupancyHistory={occupancyHistory}
            monthlyTrend={monthlyTrendData}
            chartColors={chartColors}
          />
        )}
        {tab === 'occupancy' && (
          <OccupancyTab data={occupancyHistory} chartColors={chartColors} />
        )}
        {tab === 'revenue' && (
          <RevenueTab byChannel={revenueByChannel} bySource={sourceBreakdown} chartColors={chartColors} />
        )}
        {tab === 'expenses' && (
          <ExpensesTab byCategory={expensesByCategory} loading={loading} />
        )}
        {tab === 'guests' && (
          <GuestsTab topGuests={topGuests} />
        )}
        {tab === 'operational' && (
          <OperationalTab tickets={tickets} checklists={checklistExecutions} />
        )}
      </div>
    </div>
  )
}

// ─── Tab: Performance ────────────────────────────────────────────────

function PerformanceTab({
  occupancyHistory, monthlyTrend, chartColors,
}: {
  occupancyHistory: RevparAdrRow[]
  monthlyTrend: { month: string; value: number }[]
  chartColors: ReturnType<typeof useChartColors>
}) {
  return (
    <div className="space-y-5">
      {/* Receita diária */}
      <div className="card-glass p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-lg text-ink-700">Receita diária</h2>
          <span className="text-[10px] uppercase tracking-wide text-ink-500">{occupancyHistory.length} dias</span>
        </div>
        {occupancyHistory.length === 0 ? (
          <div className="h-52 flex items-center justify-center text-sm text-ink-500">
            Sem dados no período selecionado.
          </div>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={occupancyHistory}>
                <defs>
                  <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={chartColors.sage} stopOpacity={0.4} />
                    <stop offset="100%" stopColor={chartColors.sage} stopOpacity={0.05} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false}
                  tickFormatter={v => new Date(v + 'T00:00').toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })} />
                <YAxis tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false}
                  tickFormatter={v => `R$${(v / 1000).toFixed(0)}k`} />
                <Tooltip
                  formatter={(v: number) => fmtBRL(v)}
                  labelFormatter={(v: string) => new Date(v + 'T00:00').toLocaleDateString(getBcpLocaleNow())}
                  contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }}
                />
                <Area type="monotone" dataKey="revenue" stroke={chartColors.sage} strokeWidth={1.5} fill="url(#revGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Tendência mensal */}
      {monthlyTrend && monthlyTrend.length > 0 && (
        <div className="card-glass p-5">
          <h2 className="font-display text-lg text-ink-700 mb-4">Tendência mensal (12m)</h2>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false}
                  tickFormatter={v => `R$${(v / 1000).toFixed(0)}k`} />
                <Tooltip formatter={(v: number) => fmtBRL(v)} contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }} />
                <Line type="monotone" dataKey="value" stroke={chartColors.sage} strokeWidth={1.5} dot={{ fill: chartColors.sage, r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Tab: Ocupação ───────────────────────────────────────────────────

function OccupancyTab({ data, chartColors }: { data: RevparAdrRow[]; chartColors: ReturnType<typeof useChartColors> }) {
  return (
    <div className="space-y-5">
      <div className="card-glass p-5">
        <h2 className="font-display text-lg text-ink-700 mb-4">OCC · ADR · RevPAR diários</h2>
        {data.length === 0 ? (
          <div className="h-52 flex items-center justify-center text-sm text-ink-500">
            Sem dados no período.
          </div>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false}
                  tickFormatter={v => new Date(v + 'T00:00').toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false}
                  tickFormatter={v => `R$${v}`} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false}
                  tickFormatter={v => `${v}%`} domain={[0, 100]} />
                <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line yAxisId="left" type="monotone" dataKey="adr" stroke={chartColors.sage} strokeWidth={1.5} name="ADR" dot={false} />
                <Line yAxisId="left" type="monotone" dataKey="revpar" stroke="#D9621C" strokeWidth={1.5} name="RevPAR" dot={false} />
                <Line yAxisId="right" type="monotone" dataKey="occ_pct" stroke={chartColors.axisTick} strokeWidth={1.5} strokeDasharray="4 4" name="OCC %" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Tabela detalhe */}
      {data.length > 0 && (
        <div className="card-glass overflow-hidden">
          <div className="p-4 border-b border-bone-300/40">
            <h3 className="font-display text-base text-ink-700">Detalhe diário</h3>
          </div>
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-xs">
              <thead className="bg-bone-100/50 sticky top-0">
                <tr className="text-ink-500">
                  <th className="text-left p-2 font-medium">Data</th>
                  <th className="text-right p-2 font-medium">Vendidos</th>
                  <th className="text-right p-2 font-medium">Disponíveis</th>
                  <th className="text-right p-2 font-medium">OCC</th>
                  <th className="text-right p-2 font-medium">ADR</th>
                  <th className="text-right p-2 font-medium">RevPAR</th>
                  <th className="text-right p-2 font-medium">Receita</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-bone-300/30">
                {data.map(r => (
                  <tr key={r.date} className="text-ink-700 hover:bg-bone-100/40">
                    <td className="p-2 font-mono">{new Date(r.date + 'T00:00').toLocaleDateString(getBcpLocaleNow())}</td>
                    <td className="text-right p-2 tabular-nums">{r.rooms_sold}</td>
                    <td className="text-right p-2 tabular-nums text-ink-500">{r.rooms_available}</td>
                    <td className={cn('text-right p-2 tabular-nums', r.occ_pct > 70 ? 'text-sage-700' : r.occ_pct < 40 ? 'text-status-alert' : 'text-status-attention')}>
                      {fmtPct(r.occ_pct)}
                    </td>
                    <td className="text-right p-2 tabular-nums">{fmtBRL0(r.adr)}</td>
                    <td className="text-right p-2 tabular-nums">{fmtBRL0(r.revpar)}</td>
                    <td className="text-right p-2 tabular-nums font-medium">{fmtBRL0(r.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Tab: Receita ────────────────────────────────────────────────────

const PIE_COLORS = ['#1F5C5E', '#D9621C', '#4E8580', '#86AFA8', '#B23A48', '#7E735F', '#0E2A33', '#D2C4A8']

function RevenueTab({ byChannel, bySource, chartColors }: { byChannel: ChannelRow[]; bySource: SourceRow[]; chartColors: ReturnType<typeof useChartColors> }) {
  const total = byChannel.reduce((s, c) => s + Number(c.revenue), 0)
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Por canal */}
        <div className="card-glass p-5">
          <h2 className="font-display text-lg text-ink-700 mb-4">Por canal</h2>
          {byChannel.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-sm text-ink-500">Sem dados.</div>
          ) : (
            <>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={byChannel} dataKey="revenue" nameKey="channel" cx="50%" cy="50%" outerRadius={70} innerRadius={40}>
                      {byChannel.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                    </Pie>
                    <Tooltip formatter={(v: number) => fmtBRL(v)} contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-1.5 mt-3">
                {byChannel.slice(0, 5).map((c, i) => (
                  <div key={c.channel} className="flex items-center gap-2 text-xs">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: PIE_COLORS[i % PIE_COLORS.length] }} />
                    <span className="flex-1 text-ink-700 capitalize">{c.channel.replace(/_/g, ' ')}</span>
                    <span className="text-ink-500 tabular-nums">{c.count}</span>
                    <span className="text-ink-700 tabular-nums font-medium w-24 text-right">{fmtBRL0(c.revenue)}</span>
                    <span className="text-ink-400 tabular-nums w-12 text-right">{total > 0 ? fmtPct(c.revenue / total * 100) : '0%'}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Por origem (Sprint 12) */}
        <div className="card-glass p-5">
          <h2 className="font-display text-lg text-ink-700 mb-4">Por origem</h2>
          <p className="text-[11px] text-ink-500 mb-3">Categorias source: direct, OTA, corporate, agency, etc.</p>
          {bySource.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-sm text-ink-500">
              Sem reservas categorizadas.
            </div>
          ) : (
            <div className="space-y-2">
              {bySource.map(s => (
                <div key={s.category} className="flex items-center gap-3">
                  <span className="text-xs text-ink-700 capitalize w-24 shrink-0">{s.category.replace(/_/g, ' ')}</span>
                  <div className="flex-1 h-2 bg-bone-200/60 rounded-full overflow-hidden">
                    <div className="h-full bg-sage-500" style={{ width: `${s.pct_of_total}%` }} />
                  </div>
                  <span className="text-xs text-ink-500 w-10 text-right tabular-nums">{fmtPct(s.pct_of_total)}</span>
                  <span className="text-xs text-ink-700 w-24 text-right tabular-nums font-medium">{fmtBRL0(s.revenue)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Tabela detalhe canal */}
      {byChannel.length > 0 && (
        <div className="card-glass overflow-hidden">
          <div className="p-4 border-b border-bone-300/40">
            <h3 className="font-display text-base text-ink-700">Receita por canal · detalhe</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-bone-100/50">
                <tr className="text-ink-500">
                  <th className="text-left p-2 font-medium">Canal</th>
                  <th className="text-right p-2 font-medium">Reservas</th>
                  <th className="text-right p-2 font-medium">Receita</th>
                  <th className="text-right p-2 font-medium">% do total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-bone-300/30">
                {byChannel.map(c => (
                  <tr key={c.channel} className="text-ink-700 hover:bg-bone-100/40">
                    <td className="p-2 capitalize">{c.channel.replace(/_/g, ' ')}</td>
                    <td className="text-right p-2 tabular-nums">{c.count}</td>
                    <td className="text-right p-2 tabular-nums font-medium">{fmtBRL(c.revenue)}</td>
                    <td className="text-right p-2 tabular-nums text-ink-500">{total > 0 ? fmtPct(c.revenue / total * 100) : '0%'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Tab: Despesas ───────────────────────────────────────────────────

function ExpensesTab({
  byCategory, loading,
}: {
  byCategory: { category: string; spent: number; budgeted: number }[]
  loading: boolean
}) {
  if (loading) {
    return (
      <div className="card-glass p-12 text-center text-sm text-ink-500">Carregando despesas…</div>
    )
  }

  const totalSpent = byCategory.reduce((s, c) => s + c.spent, 0)

  if (byCategory.length === 0 || totalSpent === 0) {
    return (
      <div className="card-glass p-12 text-center">
        <TrendingDown size={32} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
        <p className="font-display text-lg text-ink-700 mb-1.5">Sem despesas no período.</p>
        <p className="text-sm text-ink-500">
          Lance despesas em <span className="font-mono text-ink-700">/manager/financial</span> ou ajuste o filtro de período.
        </p>
      </div>
    )
  }

  const total = totalSpent
  const totalBudget = byCategory.reduce((s, c) => s + c.budgeted, 0)
  const monthlyBudget = { categories: byCategory }

  return (
    <div className="space-y-5">
      {/* Resumo */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="card-glass p-4">
          <div className="text-[10px] uppercase tracking-wide text-ink-500 mb-1">Realizado</div>
          <div className="font-display text-2xl text-ink-700 tabular-nums">{fmtBRL0(total)}</div>
        </div>
        <div className="card-glass p-4">
          <div className="text-[10px] uppercase tracking-wide text-ink-500 mb-1">Orçado</div>
          <div className="font-display text-2xl text-ink-700 tabular-nums">{fmtBRL0(totalBudget)}</div>
        </div>
        <div className={cn(
          'card-glass p-4',
          total > totalBudget && 'ring-1 ring-status-alert/30',
        )}>
          <div className="text-[10px] uppercase tracking-wide text-ink-500 mb-1">Diferença</div>
          <div className={cn(
            'font-display text-2xl tabular-nums',
            total > totalBudget ? 'text-status-alert' : 'text-sage-700',
          )}>
            {total > totalBudget ? '+' : ''}{fmtBRL0(total - totalBudget)}
          </div>
        </div>
      </div>

      {/* Por categoria */}
      <div className="card-glass p-5">
        <h2 className="font-display text-lg text-ink-700 mb-4">Por categoria</h2>
        <div className="space-y-3">
          {monthlyBudget.categories.map(cat => {
            const pct = cat.budgeted > 0 ? (cat.spent / cat.budgeted) * 100 : 0
            const diff = cat.budgeted - cat.spent
            return (
              <div key={cat.category} className="flex items-center gap-3 flex-wrap">
                <p className="w-32 text-sm text-ink-700 truncate flex-shrink-0">{cat.category}</p>
                <div className="flex-1 min-w-[120px] h-2 bg-bone-200/60 rounded-full overflow-hidden">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all',
                      pct > 100 ? 'bg-status-alert' :
                      pct > 80 ? 'bg-status-attention' :
                      'bg-sage-500',
                    )}
                    style={{ width: `${Math.min(pct, 100)}%` }}
                  />
                </div>
                <span className="text-xs text-ink-500 w-12 text-right tabular-nums shrink-0">{pct.toFixed(0)}%</span>
                <span className="text-xs text-ink-700 w-24 text-right tabular-nums font-medium shrink-0">{fmtBRL0(cat.spent)}</span>
                <span className={cn(
                  'text-xs w-24 text-right tabular-nums shrink-0',
                  diff >= 0 ? 'text-sage-700' : 'text-status-alert',
                )}>
                  {diff >= 0 ? '+' : ''}{fmtBRL0(diff)}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ─── Tab: Hóspedes ───────────────────────────────────────────────────

function GuestsTab({ topGuests }: { topGuests: TopGuestRow[] }) {
  if (topGuests.length === 0) {
    return (
      <div className="card-glass p-12 text-center">
        <Users size={32} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
        <p className="font-display text-lg text-ink-700 mb-1.5">Sem hóspedes ainda.</p>
        <p className="text-sm text-ink-500">Top hóspedes (volume + receita) aparecem aqui.</p>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="card-glass overflow-hidden">
        <div className="p-4 border-b border-bone-300/40">
          <h2 className="font-display text-lg text-ink-700">Top {topGuests.length} hóspedes</h2>
          <p className="text-xs text-ink-500 mt-0.5">Ordenados por receita acumulada</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-bone-100/50">
              <tr className="text-ink-500">
                <th className="text-left p-3 font-medium w-10">#</th>
                <th className="text-left p-3 font-medium">Hóspede</th>
                <th className="text-right p-3 font-medium">Estadias</th>
                <th className="text-right p-3 font-medium">Receita</th>
                <th className="text-right p-3 font-medium">Última estadia</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-bone-300/30">
              {topGuests.map((g, i) => (
                <tr key={g.guest_id} className="text-ink-700 hover:bg-bone-100/40">
                  <td className="p-3 font-mono text-ink-500">{i + 1}</td>
                  <td className="p-3 font-medium">{g.guest_name}</td>
                  <td className="text-right p-3 tabular-nums">{g.stays}</td>
                  <td className="text-right p-3 tabular-nums font-medium">{fmtBRL(g.total_revenue)}</td>
                  <td className="text-right p-3 text-ink-500">
                    {g.last_stay ? new Date(g.last_stay).toLocaleDateString(getBcpLocaleNow()) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ─── Tab: Operacional ────────────────────────────────────────────────

function OperationalTab({ tickets, checklists }: { tickets: { status: string }[]; checklists: { status: string }[] }) {
  const totalTickets = tickets.length
  const resolvedTickets = tickets.filter(t => t.status === 'resolved').length
  const openTickets = tickets.filter(t => t.status !== 'resolved').length
  const completionRate = checklists.length > 0
    ? Math.round((checklists.filter(c => c.status === 'completed').length / checklists.length) * 100)
    : 0

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <KpiBig
          icon={<CheckCircle2 size={14} strokeWidth={1.5} />}
          label="Checklists concluídos"
          value={`${completionRate}%`}
          tone={completionRate > 80 ? 'sage' : completionRate < 50 ? 'alert' : 'attention'}
        />
        <KpiBig
          icon={<Wrench size={14} strokeWidth={1.5} />}
          label="Tickets resolvidos"
          value={String(resolvedTickets)}
          tone="sage"
        />
        <KpiBig
          icon={<Package size={14} strokeWidth={1.5} />}
          label="Tickets abertos"
          value={String(openTickets)}
          tone={openTickets > 5 ? 'alert' : 'attention'}
        />
      </div>

      <div className="card-glass p-5">
        <h2 className="font-display text-lg text-ink-700 mb-2">Operação</h2>
        <p className="text-sm text-ink-500">
          {totalTickets} tickets · {checklists.length} checklists no histórico ·
          tempo médio de resolução em construção (próxima sprint).
        </p>
      </div>
    </div>
  )
}

// ─── Atomos compartilhados ──────────────────────────────────────────

function KpiBig({
  icon, label, value, tone,
}: {
  icon: React.ReactNode
  label: string
  value: string
  tone: 'ink' | 'sage' | 'alert' | 'attention'
}) {
  const colorClass = tone === 'sage' ? 'text-sage-700'
    : tone === 'alert' ? 'text-status-alert'
    : tone === 'attention' ? 'text-status-attention'
    : 'text-ink-700'
  return (
    <div className="card-glass p-4">
      <div className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-ink-500 mb-1">
        {icon}
        <span>{label}</span>
      </div>
      <div className={cn('font-display text-2xl tabular-nums mt-0.5', colorClass)}>{value}</div>
    </div>
  )
}
