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
 * Sprint 14 · Mobius Hotel liquid glass · usa RPCs analytics_* existentes.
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
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { GlassTooltip, useGlassChart } from './_components/chart-kit'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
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
    doc.setTextColor(14, 42, 51)
    doc.text(`Relatório · ${propName}`, 14, 18)
    doc.setFontSize(10)
    doc.setTextColor(93, 116, 121)
    doc.text(`Período: ${range.label} (${range.from} → ${range.to})`, 14, 25)
    doc.text(`Gerado em: ${new Date().toLocaleString(getBcpLocaleNow())}`, 14, 30)

    let y = 40

    // KPIs
    if (aggregateRevpar) {
      doc.setFontSize(13)
      doc.setTextColor(14, 42, 51)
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
      doc.setTextColor(14, 42, 51)
      doc.text('Receita por canal', 14, y); y += 4
      autoTable(doc, {
        startY: y,
        head: [['Canal', 'Reservas', 'Receita', '% do total']],
        body: revenueByChannel.map(r => [
          r.channel, String(r.count), fmtBRL(r.revenue), fmtPct(r.pct ?? 0),
        ]),
        styles: { fontSize: 9 },
        headStyles: { fillColor: [14, 42, 51], textColor: [247, 242, 232] },
      })
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10
    }

    // Top guests
    if (topGuests.length > 0) {
      if (y > 240) { doc.addPage(); y = 18 }
      doc.setFontSize(13)
      doc.setTextColor(14, 42, 51)
      doc.text('Top hóspedes', 14, y); y += 4
      autoTable(doc, {
        startY: y,
        head: [['Hóspede', 'Estadias', 'Receita acumulada', 'Última estadia']],
        body: topGuests.map(g => [
          g.guest_name, String(g.stays), fmtBRL(g.total_revenue),
          g.last_stay ? new Date(g.last_stay).toLocaleDateString(getBcpLocaleNow()) : '—',
        ]),
        styles: { fontSize: 9 },
        headStyles: { fillColor: [14, 42, 51], textColor: [247, 242, 232] },
      })
    }

    // Footer
    const pages = doc.getNumberOfPages()
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i)
      doc.setFontSize(8)
      doc.setTextColor(93, 116, 121)
      doc.text(`Mobius Hotel · Hospitality OS · ${propName}`, 14, doc.internal.pageSize.height - 10)
      doc.text(`${i}/${pages}`, doc.internal.pageSize.width - 20, doc.internal.pageSize.height - 10)
    }

    doc.save(`relatorio_${propName.replace(/\s+/g, '_').toLowerCase()}_${range.from}_${range.to}.pdf`)
    toast.success('PDF baixado')
  }

  // ─── Render ──────────────────────────────────────────────────────
  const waiting = loading && occupancyHistory.length === 0 && revenueByChannel.length === 0

  return (
    <div className="page-enter min-h-screen">
      <Header title="Relatórios" />
      <div className="mx-auto max-w-[1440px] px-5 md:px-10 py-8 space-y-7">

        {/* Cabeçalho com filtros + export */}
        <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
          <Reveal className="min-w-0 max-w-2xl">
            <p className="kicker mb-3">Receita · relatórios</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">Relatórios</h1>
            <p className="mono-label mt-3">
              {range.label} · {new Date(range.from + 'T00:00').toLocaleDateString(getBcpLocaleNow())} → {new Date(range.to + 'T00:00').toLocaleDateString(getBcpLocaleNow())}
            </p>
            <div className="mt-4 flex items-center gap-2">
              <Link href="/manager/reports/dre" className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
                <Receipt size={13} strokeWidth={1.5} />
                DRE / P&L
              </Link>
              <Link href="/manager/reports/analytics" className="cc-btn-ghost !px-3.5 !py-1.5 !text-xs">
                <BarChart3 size={13} strokeWidth={1.5} />
                Analíticos
              </Link>
            </div>
          </Reveal>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Período */}
            <div role="tablist" aria-label="Período" className="glass-subtle inline-flex flex-wrap gap-1 rounded-[22px] p-1">
              {(['today', '7d', '30d', 'mtd', 'ytd', 'custom'] as PeriodOption[]).map(p => (
                <button
                  key={p}
                  role="tab"
                  aria-selected={period === p}
                  onClick={() => setPeriod(p)}
                  className={cn(SEG_BTN, period === p ? SEG_ON : SEG_OFF)}
                >
                  {PERIOD_LABEL[p]}
                </button>
              ))}
            </div>

            {/* Intervalo custom (visível quando period='custom') */}
            {period === 'custom' && (
              <div className="glass-subtle rounded-full px-2 py-1 inline-flex gap-2 items-center animate-fade-in">
                <input
                  type="date" value={customRange.from}
                  aria-label="De"
                  onChange={e => setCustomRange({ ...customRange, from: e.target.value })}
                  className="input !py-1 !px-3 !text-xs !w-36 font-mono"
                />
                <span className="mono-label">até</span>
                <input
                  type="date" value={customRange.to}
                  aria-label="Até"
                  onChange={e => setCustomRange({ ...customRange, to: e.target.value })}
                  className="input !py-1 !px-3 !text-xs !w-36 font-mono"
                />
              </div>
            )}

            {/* Exportar */}
            <div className="relative">
              <button
                onClick={() => setExportOpen(o => !o)}
                aria-expanded={exportOpen}
                aria-haspopup="menu"
                className="cc-btn-primary !px-4 !py-2 !text-xs"
              >
                <Download size={13} strokeWidth={1.5} />
                Exportar
                <ChevronDown size={12} strokeWidth={1.5} className={cn('transition-transform duration-mh-fast ease-mh', exportOpen && 'rotate-180')} />
              </button>
              {exportOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setExportOpen(false)} />
                  <div role="menu" className="absolute right-0 top-full mt-2 z-50 glass-strong rounded-[16px] p-1.5 min-w-[220px] animate-scale-in origin-top-right">
                    <button
                      role="menuitem"
                      onClick={() => { setExportOpen(false); exportPDF() }}
                      className={MENU_ITEM}
                    >
                      <FileText size={14} strokeWidth={1.5} className="text-clay-500" />
                      Resumo executivo
                      <span className="ml-auto mono-label">PDF</span>
                    </button>
                    <button
                      role="menuitem"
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
                      className={MENU_ITEM}
                    >
                      <FileSpreadsheet size={14} strokeWidth={1.5} className="text-sage-600" />
                      Tabela atual
                      <span className="ml-auto mono-label">CSV</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* KPIs (sempre visíveis) */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiBig
            icon={<DollarSign size={15} strokeWidth={1.5} />}
            label="Receita"
            value={loading ? null : aggregateRevpar?.revenue ?? 0}
            format={fmtBRL0}
            tone="ink"
          />
          <KpiBig
            icon={<BedDouble size={15} strokeWidth={1.5} />}
            label="Ocupação"
            value={loading ? null : aggregateRevpar?.occ ?? 0}
            format={fmtPct}
            tone={aggregateRevpar && aggregateRevpar.occ > 70 ? 'sage' : aggregateRevpar && aggregateRevpar.occ < 40 ? 'alert' : 'attention'}
          />
          <KpiBig
            icon={<TrendingUp size={15} strokeWidth={1.5} />}
            label="ADR"
            value={loading ? null : aggregateRevpar?.adr ?? 0}
            format={fmtBRL0}
            tone="ink"
          />
          <KpiBig
            icon={<Layers size={15} strokeWidth={1.5} />}
            label="RevPAR"
            value={loading ? null : aggregateRevpar?.revpar ?? 0}
            format={fmtBRL0}
            tone="sage"
          />
        </div>

        {/* Abas */}
        <div role="tablist" aria-label="Relatórios" className="glass-subtle inline-flex gap-1 rounded-full p-1 overflow-x-auto max-w-full">
          {TAB_DEFS.map(td => {
            const Icon = td.icon
            return (
              <button
                key={td.id}
                role="tab"
                aria-selected={tab === td.id}
                onClick={() => setTab(td.id)}
                className={cn(SEG_BTN, 'shrink-0 !text-sm !px-4', tab === td.id ? SEG_ON : SEG_OFF)}
              >
                <Icon size={14} strokeWidth={1.5} />
                <span>{td.label}</span>
              </button>
            )
          })}
        </div>

        {/* Conteúdo das abas */}
        {waiting && tab !== 'expenses' ? (
          <div className="space-y-5" aria-busy="true" aria-live="polite">
            <div className="h-80 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            <div className="h-56 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            <span className="sr-only">Carregando relatório</span>
          </div>
        ) : (
          <Reveal key={tab} y={10}>
            {tab === 'performance' && (
              <PerformanceTab
                occupancyHistory={occupancyHistory}
                monthlyTrend={monthlyTrendData}
              />
            )}
            {tab === 'occupancy' && (
              <OccupancyTab data={occupancyHistory} />
            )}
            {tab === 'revenue' && (
              <RevenueTab byChannel={revenueByChannel} bySource={sourceBreakdown} />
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
          </Reveal>
        )}
      </div>
    </div>
  )
}

// ─── Estilos locais ─────────────────────────────────────────────────

const SEG_BTN = 'rounded-full px-3.5 py-1.5 text-xs whitespace-nowrap inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh'
const SEG_ON = 'mh-nav-pill text-ink-700 font-medium'
const SEG_OFF = 'text-ink-400 hover:text-ink-700'
const MENU_ITEM = 'w-full text-left px-3 py-2.5 rounded-[12px] text-sm text-ink-700 inline-flex items-center gap-2.5 transition-colors duration-mh-fast hover:bg-ink-700/[0.05] dark:hover:bg-bone-100/[0.06]'
const TH = 'px-3 py-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-400'

/** Card de seção com kicker + título display. */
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

function ChartEmpty({ label = 'Sem dados no período.' }: { label?: string }) {
  return (
    <div className="h-52 flex flex-col items-center justify-center text-center">
      <p className="font-display text-lg text-ink-500">{label}</p>
      <p className="mono-label mt-2">ajuste o período</p>
    </div>
  )
}

const shortDate = (v: string) =>
  new Date(v + 'T00:00').toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })

// ─── Tab: Performance ────────────────────────────────────────────────

function PerformanceTab({
  occupancyHistory, monthlyTrend,
}: {
  occupancyHistory: RevparAdrRow[]
  monthlyTrend: { month: string; value: number }[]
}) {
  const chart = useGlassChart()
  const { c } = chart
  return (
    <div className="space-y-5">
      {/* Receita diária */}
      <Panel kicker="Receita" title="Receita diária" meta={`${occupancyHistory.length} dias`}>
        {occupancyHistory.length === 0 ? (
          <ChartEmpty />
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={occupancyHistory} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                <defs>
                  <linearGradient id="mh-rep-rev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={c.verdigris} stopOpacity={0.32} />
                    <stop offset="100%" stopColor={c.verdigris} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...chart.grid} />
                <XAxis dataKey="date" {...chart.axis} tickFormatter={shortDate} minTickGap={16} />
                <YAxis {...chart.axis} tickFormatter={v => `R$${(v / 1000).toFixed(0)}k`} />
                <Tooltip
                  content={<GlassTooltip />}
                  cursor={chart.lineCursor}
                  formatter={(v: number) => [fmtBRL(v), 'Receita']}
                  labelFormatter={(v: string) => new Date(v + 'T00:00').toLocaleDateString(getBcpLocaleNow())}
                />
                <Area type="monotone" dataKey="revenue" stroke={c.verdigris} strokeWidth={2} fill="url(#mh-rep-rev)"
                  activeDot={{ r: 4, fill: c.ember, strokeWidth: 2, stroke: c.surface }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      {/* Tendência mensal — ocupação média por mês */}
      {monthlyTrend && monthlyTrend.length > 0 && (
        <Panel kicker="Ocupação" title="Tendência mensal" meta="12 meses">
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyTrend} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid {...chart.grid} />
                <XAxis dataKey="month" {...chart.axis} />
                <YAxis {...chart.axis} tickFormatter={v => `${v}%`} domain={[0, 100]} />
                <Tooltip
                  content={<GlassTooltip />}
                  cursor={chart.lineCursor}
                  formatter={(v: number) => [fmtPct(Number(v)), 'Ocupação']}
                />
                <Line type="monotone" dataKey="value" stroke={c.verdigris} strokeWidth={2}
                  dot={{ r: 3, fill: c.verdigris, strokeWidth: 0 }}
                  activeDot={{ r: 5, fill: c.ember, strokeWidth: 2, stroke: c.surface }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      )}
    </div>
  )
}

// ─── Tab: Ocupação ───────────────────────────────────────────────────

function OccupancyTab({ data }: { data: RevparAdrRow[] }) {
  const chart = useGlassChart()
  const { c } = chart
  if (data.length === 0) {
    return (
      <Panel kicker="Ocupação" title="OCC · ADR · RevPAR diários">
        <ChartEmpty />
      </Panel>
    )
  }
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Valores em R$ — um eixo só */}
        <Panel kicker="Tarifa" title="ADR e RevPAR" meta="R$ por noite">
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                <CartesianGrid {...chart.grid} />
                <XAxis dataKey="date" {...chart.axis} tickFormatter={shortDate} minTickGap={16} />
                <YAxis {...chart.axis} tickFormatter={v => `R$${v}`} />
                <Tooltip
                  content={<GlassTooltip />}
                  cursor={chart.lineCursor}
                  labelFormatter={(v: string) => new Date(v + 'T00:00').toLocaleDateString(getBcpLocaleNow())}
                  formatter={(v: number, name: string) => [fmtBRL0(v), name]}
                />
                <Legend {...chart.legend} formatter={(v: string) => chart.legendLabel(v)} />
                <Line type="monotone" dataKey="adr" stroke={c.verdigris} strokeWidth={2} name="ADR" dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: c.surface }} />
                <Line type="monotone" dataKey="revpar" stroke={c.ember} strokeWidth={2} name="RevPAR" dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: c.surface }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        {/* Ocupação % — gráfico próprio (sem eixo duplo) */}
        <Panel kicker="Ocupação" title="Ocupação diária" meta="% dos quartos">
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="mh-rep-occ" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={c.verdigris} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={c.verdigris} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...chart.grid} />
                <XAxis dataKey="date" {...chart.axis} tickFormatter={shortDate} minTickGap={16} />
                <YAxis {...chart.axis} tickFormatter={v => `${v}%`} domain={[0, 100]} />
                <Tooltip
                  content={<GlassTooltip />}
                  cursor={chart.lineCursor}
                  labelFormatter={(v: string) => new Date(v + 'T00:00').toLocaleDateString(getBcpLocaleNow())}
                  formatter={(v: number) => [fmtPct(Number(v)), 'Ocupação']}
                />
                <Area type="monotone" dataKey="occ_pct" stroke={c.verdigris} strokeWidth={2} fill="url(#mh-rep-occ)"
                  activeDot={{ r: 4, fill: c.ember, strokeWidth: 2, stroke: c.surface }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Tabela detalhe */}
      <div className="card-luxury overflow-hidden">
        <div className="px-5 py-4 border-b border-bone-200 flex items-center justify-between gap-3">
          <h3 className="font-display text-lg text-ink-700">Detalhe diário</h3>
          <span className="mono-label">{data.length} dias</span>
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10 bg-[color:var(--glass-bg-strong)]">
              <tr className="border-b border-bone-200">
                <th className={cn(TH, 'text-left')}>Data</th>
                <th className={cn(TH, 'text-right')}>Vendidos</th>
                <th className={cn(TH, 'text-right')}>Disponíveis</th>
                <th className={cn(TH, 'text-right')}>OCC</th>
                <th className={cn(TH, 'text-right')}>ADR</th>
                <th className={cn(TH, 'text-right')}>RevPAR</th>
                <th className={cn(TH, 'text-right')}>Receita</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-bone-200">
              {data.map(r => (
                <tr key={r.date} className="text-ink-700">
                  <td className="px-3 py-2 font-mono">{new Date(r.date + 'T00:00').toLocaleDateString(getBcpLocaleNow())}</td>
                  <td className="text-right px-3 py-2 font-mono tabular-nums">{r.rooms_sold}</td>
                  <td className="text-right px-3 py-2 font-mono tabular-nums text-ink-400">{r.rooms_available}</td>
                  <td className="text-right px-3 py-2">
                    <span className={cn(
                      'inline-flex items-center gap-1.5 font-mono tabular-nums',
                      r.occ_pct > 70 ? 'text-sage-700' : r.occ_pct < 40 ? 'text-status-alert-text' : 'text-status-attention-text',
                    )}>
                      <span className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        r.occ_pct > 70 ? 'bg-sage-500' : r.occ_pct < 40 ? 'bg-status-alert' : 'bg-status-attention-dot',
                      )} aria-hidden />
                      {fmtPct(r.occ_pct)}
                    </span>
                  </td>
                  <td className="text-right px-3 py-2 font-mono tabular-nums">{fmtBRL0(r.adr)}</td>
                  <td className="text-right px-3 py-2 font-mono tabular-nums">{fmtBRL0(r.revpar)}</td>
                  <td className="text-right px-3 py-2 font-mono tabular-nums font-medium">{fmtBRL0(r.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ─── Tab: Receita ────────────────────────────────────────────────────

/** Cor fixa por canal (a cor acompanha a entidade, não a posição). */
const CHANNEL_SLOT: Record<string, number> = {
  direct: 0, booking_com: 1, booking: 1, airbnb: 2, expedia: 3,
  decolar: 4, walk_in: 5, phone: 6, corporate: 7,
}
function channelColor(series: string[], channel: string, i: number): string {
  const slot = CHANNEL_SLOT[channel] ?? i
  return series[slot % series.length]
}

function RevenueTab({ byChannel, bySource }: { byChannel: ChannelRow[]; bySource: SourceRow[] }) {
  const chart = useGlassChart()
  const { c } = chart
  const total = byChannel.reduce((s, ch) => s + Number(ch.revenue), 0)
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Por canal */}
        <Panel kicker="Distribuição" title="Por canal" meta={byChannel.length ? fmtBRL0(total) : undefined}>
          {byChannel.length === 0 ? (
            <ChartEmpty label="Sem reservas no período." />
          ) : (
            <>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={byChannel} dataKey="revenue" nameKey="channel" cx="50%" cy="50%"
                      outerRadius={78} innerRadius={52} paddingAngle={2} stroke={c.surface} strokeWidth={2}>
                      {byChannel.map((ch, i) => <Cell key={ch.channel} fill={channelColor(c.series, ch.channel, i)} />)}
                    </Pie>
                    <Tooltip
                      content={<GlassTooltip />}
                      formatter={(v: number, name: string) => [fmtBRL(v), String(name).replace(/_/g, ' ')]}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="space-y-2 mt-4">
                {byChannel.slice(0, 5).map((ch, i) => (
                  <li key={ch.channel} className="flex items-center gap-2.5 text-xs">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: channelColor(c.series, ch.channel, i) }} aria-hidden />
                    <span className="flex-1 text-ink-700 capitalize truncate">{ch.channel.replace(/_/g, ' ')}</span>
                    <span className="font-mono text-ink-400 tabular-nums">{ch.count}</span>
                    <span className="font-mono text-ink-700 tabular-nums w-24 text-right">{fmtBRL0(ch.revenue)}</span>
                    <span className="font-mono text-ink-400 tabular-nums w-12 text-right">{total > 0 ? fmtPct(ch.revenue / total * 100) : '0%'}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>

        {/* Por origem (Sprint 12) */}
        <Panel kicker="Origem" title="Por origem" meta="direto · OTA · corporativo">
          {bySource.length === 0 ? (
            <ChartEmpty label="Sem reservas categorizadas." />
          ) : (
            <ul className="space-y-3.5">
              {bySource.map(s => (
                <li key={s.category} className="flex items-center gap-3">
                  <span className="text-xs text-ink-700 capitalize w-24 shrink-0 truncate">{s.category.replace(/_/g, ' ')}</span>
                  <div className="flex-1 h-2 rounded-full bg-ink-700/[0.07] dark:bg-bone-100/10 overflow-hidden">
                    <div className="h-full rounded-full bg-gradient-to-r from-sage-500 to-sage-400 transition-[width] duration-mh-slow ease-mh" style={{ width: `${s.pct_of_total}%` }} />
                  </div>
                  <span className="font-mono text-[11px] text-ink-400 w-12 text-right tabular-nums">{fmtPct(s.pct_of_total)}</span>
                  <span className="font-mono text-xs text-ink-700 w-24 text-right tabular-nums">{fmtBRL0(s.revenue)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {/* Tabela detalhe canal */}
      {byChannel.length > 0 && (
        <div className="card-luxury overflow-hidden">
          <div className="px-5 py-4 border-b border-bone-200 flex items-center justify-between gap-3">
            <h3 className="font-display text-lg text-ink-700">Receita por canal</h3>
            <span className="mono-label">{byChannel.length} canais</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-bone-200">
                  <th className={cn(TH, 'text-left')}>Canal</th>
                  <th className={cn(TH, 'text-right')}>Reservas</th>
                  <th className={cn(TH, 'text-right')}>Receita</th>
                  <th className={cn(TH, 'text-right')}>% do total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-bone-200">
                {byChannel.map((ch, i) => (
                  <tr key={ch.channel} className="text-ink-700">
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center gap-2 capitalize">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: channelColor(c.series, ch.channel, i) }} aria-hidden />
                        {ch.channel.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="text-right px-3 py-2.5 font-mono tabular-nums">{ch.count}</td>
                    <td className="text-right px-3 py-2.5 font-mono tabular-nums font-medium">{fmtBRL(ch.revenue)}</td>
                    <td className="text-right px-3 py-2.5 font-mono tabular-nums text-ink-400">{total > 0 ? fmtPct(ch.revenue / total * 100) : '0%'}</td>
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
      <div className="space-y-5" aria-busy="true" aria-live="polite">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[0, 1, 2].map(i => (
            <div key={i} className="h-24 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
          ))}
        </div>
        <div className="h-64 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
        <span className="sr-only">Carregando despesas</span>
      </div>
    )
  }

  const totalSpent = byCategory.reduce((s, c) => s + c.spent, 0)

  if (byCategory.length === 0 || totalSpent === 0) {
    return (
      <div className="card-luxury">
        <EmptyState
          icon={<TrendingDown size={24} strokeWidth={1.5} />}
          title="Sem despesas no período."
          description="Lance despesas no Financeiro ou ajuste o período."
          meta="despesas · R$ 0"
        />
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
        <div className="card-luxury p-5">
          <div className="kicker">Realizado</div>
          <div className="mt-3 font-display text-[30px] leading-none text-ink-700 tabular-nums"><CountUp value={total} format={fmtBRL0} /></div>
        </div>
        <div className="card-luxury p-5">
          <div className="kicker">Orçado</div>
          <div className="mt-3 font-display text-[30px] leading-none text-ink-700 tabular-nums"><CountUp value={totalBudget} format={fmtBRL0} /></div>
        </div>
        <div className={cn('card-luxury p-5', total > totalBudget && 'border-status-alert-border')}>
          <div className="kicker">Diferença</div>
          <div className={cn(
            'mt-3 font-display text-[30px] leading-none tabular-nums',
            total > totalBudget ? 'text-status-alert' : 'text-sage-600',
          )}>
            {total > totalBudget ? '+' : ''}<CountUp value={total - totalBudget} format={fmtBRL0} />
          </div>
        </div>
      </div>

      {/* Por categoria */}
      <Panel kicker="Despesas" title="Por categoria" meta={`${monthlyBudget.categories.length} categorias`}>
        <ul className="space-y-3.5">
          {monthlyBudget.categories.map(cat => {
            const pct = cat.budgeted > 0 ? (cat.spent / cat.budgeted) * 100 : 0
            const diff = cat.budgeted - cat.spent
            return (
              <li key={cat.category} className="flex items-center gap-3 flex-wrap">
                <p className="w-32 text-sm text-ink-700 truncate shrink-0">{cat.category}</p>
                <div className="flex-1 min-w-[120px] h-2 rounded-full bg-ink-700/[0.07] dark:bg-bone-100/10 overflow-hidden">
                  <div
                    className={cn(
                      'h-full rounded-full transition-[width] duration-mh-slow ease-mh',
                      pct > 100 ? 'bg-status-alert' :
                      pct > 80 ? 'bg-clay-400' :
                      'bg-sage-500',
                    )}
                    style={{ width: `${Math.min(pct, 100)}%` }}
                  />
                </div>
                <span className="font-mono text-[11px] text-ink-400 w-12 text-right tabular-nums shrink-0">{pct.toFixed(0)}%</span>
                <span className="font-mono text-xs text-ink-700 w-24 text-right tabular-nums shrink-0">{fmtBRL0(cat.spent)}</span>
                <span className={cn(
                  'font-mono text-xs w-24 text-right tabular-nums shrink-0',
                  diff >= 0 ? 'text-sage-700' : 'text-status-alert-text',
                )}>
                  {diff >= 0 ? '+' : ''}{fmtBRL0(diff)}
                </span>
              </li>
            )
          })}
        </ul>
      </Panel>
    </div>
  )
}

// ─── Tab: Hóspedes ───────────────────────────────────────────────────

function GuestsTab({ topGuests }: { topGuests: TopGuestRow[] }) {
  if (topGuests.length === 0) {
    return (
      <div className="card-luxury">
        <EmptyState
          icon={<Users size={24} strokeWidth={1.5} />}
          title="Nenhum hóspede ainda."
          description="Os hóspedes de maior volume e receita aparecem aqui."
          meta="ranking · vazio"
        />
      </div>
    )
  }

  return (
    <div className="card-luxury overflow-hidden">
      <div className="px-5 py-4 border-b border-bone-200 flex items-end justify-between gap-3">
        <div>
          <p className="kicker mb-1.5">Ranking</p>
          <h2 className="font-display text-xl text-ink-700">Top {topGuests.length} hóspedes</h2>
        </div>
        <span className="mono-label">por receita acumulada</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-bone-200">
              <th className={cn(TH, 'text-left w-12')}>#</th>
              <th className={cn(TH, 'text-left')}>Hóspede</th>
              <th className={cn(TH, 'text-right')}>Estadias</th>
              <th className={cn(TH, 'text-right')}>Receita</th>
              <th className={cn(TH, 'text-right')}>Última estadia</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-bone-200">
            {topGuests.map((g, i) => (
              <tr key={g.guest_id} className="text-ink-700">
                <td className={cn('px-3 py-3 font-display text-lg leading-none tabular-nums', i < 3 ? 'text-clay-500' : 'text-ink-300')}>
                  {String(i + 1).padStart(2, '0')}
                </td>
                <td className="px-3 py-3 font-medium text-sm">{g.guest_name}</td>
                <td className="text-right px-3 py-3 font-mono tabular-nums">{g.stays}</td>
                <td className="text-right px-3 py-3 font-mono tabular-nums font-medium">{fmtBRL(g.total_revenue)}</td>
                <td className="text-right px-3 py-3 font-mono text-ink-400">
                  {g.last_stay ? new Date(g.last_stay).toLocaleDateString(getBcpLocaleNow()) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
          icon={<CheckCircle2 size={15} strokeWidth={1.5} />}
          label="Checklists concluídos"
          value={completionRate}
          format={n => `${Math.round(n)}%`}
          tone={completionRate > 80 ? 'sage' : completionRate < 50 ? 'alert' : 'attention'}
        />
        <KpiBig
          icon={<Wrench size={15} strokeWidth={1.5} />}
          label="Tickets resolvidos"
          value={resolvedTickets}
          tone="sage"
        />
        <KpiBig
          icon={<Package size={15} strokeWidth={1.5} />}
          label="Tickets abertos"
          value={openTickets}
          tone={openTickets > 5 ? 'alert' : 'attention'}
        />
      </div>

      <Panel kicker="Operação" title="Histórico do período">
        <p className="text-sm text-ink-500">
          <span className="font-mono tabular-nums text-ink-700">{totalTickets}</span> tickets ·{' '}
          <span className="font-mono tabular-nums text-ink-700">{checklists.length}</span> checklists.
          Tempo médio de resolução chega na próxima versão.
        </p>
      </Panel>
    </div>
  )
}

// ─── Átomos compartilhados ──────────────────────────────────────────

function KpiBig({
  icon, label, value, format, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number | null
  format?: (n: number) => string
  tone: 'ink' | 'sage' | 'alert' | 'attention'
}) {
  const colorClass = tone === 'sage' ? 'text-sage-600'
    : tone === 'alert' ? 'text-status-alert'
    : tone === 'attention' ? 'text-clay-500'
    : 'text-ink-700'
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span className="text-ink-300 shrink-0">{icon}</span>
      </div>
      <div className={cn('mt-3 font-display text-[32px] leading-none tracking-[-0.02em] tabular-nums', colorClass)}>
        {value === null ? '—' : <CountUp value={value} format={format} />}
      </div>
    </div>
  )
}
