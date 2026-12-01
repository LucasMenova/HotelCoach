'use client'

import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, formatCurrency } from '@/lib/utils'
import { useChartColors } from '@/lib/useChartColors'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import {
  Sparkles, TrendingUp, TrendingDown, ChevronDown, Wallet, Hammer,
  Users, PartyPopper, ChevronRight, Download, Loader2, Check,
  Building2, Calendar as CalendarIcon, ArrowUpRight, ArrowDownRight,
} from 'lucide-react'

// ─── Types ──────────────────────────────────────────────────────────

type DigestRow = {
  id: string
  property_id: string
  month: string // 'YYYY-MM'
  total_spent: number
  budget_usage_pct: number
  opex: number
  capex: number
  highlights: Array<{ type: string; title: string; amount?: number; context?: string }>
  generated_at: string
}

type ExpenseRow = {
  id: string
  date: string
  amount: number
  category: string
  description: string
  expense_type: 'opex' | 'capex'
  supplier_name?: string | null
  capex_project_id?: string | null
}

type HouseEventRow = {
  id: string
  title: string
  type: string
  start_time: string
  end_time?: string
  expected_guest_count: number
  confirmed_guest_count?: number
  budget_cents?: number
  status: string
}

type BudgetCell = { month: number; category: string; budgeted: number }

// ─── Helpers ────────────────────────────────────────────────────────

const MONTH_NAMES_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]

// Cor segue a entidade (nunca o rank): cada categoria tem um slot fixo da
// série categórica Möbius (useChartColors().series — claro/escuro
// validados). Categorias raras dividem slot; a legenda sempre traz rótulo.
const CATEGORY_SLOT: Record<string, number> = {
  staff: 0,
  food: 1,
  maintenance: 2,
  utilities: 3,
  supplies: 4,
  amenity: 5,
  other: 6,
  taxes: 7,
  events: 3,
  cleaning: 2,
  garden: 4,
  laundry: 5,
  vehicles: 7,
}

const CATEGORY_LABELS: Record<string, string> = {
  staff: 'Equipe',
  food: 'Alimentação',
  maintenance: 'Manutenção',
  utilities: 'Utilidades',
  supplies: 'Suprimentos',
  amenity: 'Amenities',
  taxes: 'Impostos',
  events: 'Eventos',
  other: 'Outros',
  cleaning: 'Limpeza',
  garden: 'Jardim',
  laundry: 'Lavanderia',
  vehicles: 'Veículos',
}

function categoryLabel(c: string) {
  return CATEGORY_LABELS[c] ?? c
}

function categoryColor(c: string, series: string[]) {
  return series[CATEGORY_SLOT[c] ?? 6]
}

function monthLabel(month: string) {
  const [y, m] = month.split('-').map(Number)
  return `${MONTH_NAMES_PT[m - 1]} ${y}`
}

function prevMonthStr(month: string): string {
  const [y, m] = month.split('-').map(Number)
  if (m === 1) return `${y - 1}-12`
  return `${y}-${String(m - 1).padStart(2, '0')}`
}

// ─── Component ──────────────────────────────────────────────────────

export default function OwnerDigestPage() {
  const { t } = useTheme()
  const chart = useChartColors()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [allDigests, setAllDigests] = useState<DigestRow[]>([])
  const [selectedMonth, setSelectedMonth] = useState<string>('')
  const [monthExpenses, setMonthExpenses] = useState<ExpenseRow[]>([])
  const [prevMonthTotal, setPrevMonthTotal] = useState<number>(0)
  const [budgetCells, setBudgetCells] = useState<BudgetCell[]>([])
  const [houseEvents, setHouseEvents] = useState<HouseEventRow[]>([])
  const [aiNarrative, setAiNarrative] = useState<string>('')
  const [aiLoading, setAiLoading] = useState(false)
  const [monthPickerOpen, setMonthPickerOpen] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      // 1. Fetch all digests
      const d = await supabase
        .from('monthly_digests')
        .select('*')
        .eq('property_id', propertyId)
        .order('month', { ascending: false })

      const digests = (d.data ?? []) as DigestRow[]
      setAllDigests(digests)

      const today = new Date()
      const defaultMonth = digests[0]?.month ?? `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
      const m = selectedMonth || defaultMonth
      if (!selectedMonth) setSelectedMonth(m)

      // 2. Month expenses + prev month + events + budget in parallel
      const [y, mn] = m.split('-').map(Number)
      const monthStart = `${y}-${String(mn).padStart(2, '0')}-01`
      const nextY = mn === 12 ? y + 1 : y
      const nextM = mn === 12 ? 1 : mn + 1
      const monthEnd = `${nextY}-${String(nextM).padStart(2, '0')}-01`

      const prev = prevMonthStr(m)
      const [py, pmn] = prev.split('-').map(Number)
      const prevStart = `${py}-${String(pmn).padStart(2, '0')}-01`
      const prevEnd = `${y}-${String(mn).padStart(2, '0')}-01`

      const [expRes, prevRes, evRes, budgetRes] = await Promise.all([
        supabase
          .from('expenses')
          .select('id, date, amount, category, description, expense_type, supplier_name, capex_project_id')
          .eq('property_id', propertyId)
          .gte('date', monthStart)
          .lt('date', monthEnd)
          .in('status', ['registered', 'approved']),
        supabase
          .from('expenses')
          .select('amount')
          .eq('property_id', propertyId)
          .gte('date', prevStart)
          .lt('date', prevEnd)
          .in('status', ['registered', 'approved']),
        supabase
          .from('house_events')
          .select('id, title, type, start_time, end_time, expected_guest_count, confirmed_guest_count, budget_cents, status')
          .eq('property_id', propertyId)
          .gte('start_time', monthStart)
          .lt('start_time', monthEnd)
          .order('start_time', { ascending: true }),
        supabase
          .from('annual_budget_cells')
          .select('annual_budget_id, month, category, budgeted, annual_budgets!inner(property_id, year)')
          .eq('annual_budgets.property_id', propertyId)
          .eq('annual_budgets.year', y)
          .eq('month', mn - 1), // 0-indexed
      ])

      if (!expRes.error) setMonthExpenses((expRes.data ?? []) as ExpenseRow[])
      if (!prevRes.error) {
        const sum = (prevRes.data ?? []).reduce((a: number, r: { amount: number }) => a + Number(r.amount || 0), 0)
        setPrevMonthTotal(sum)
      }
      if (!evRes.error) setHouseEvents((evRes.data ?? []) as HouseEventRow[])
      if (!budgetRes.error) {
        const cells = ((budgetRes.data ?? []) as Array<{ month: number; category: string; budgeted: number }>).map(c => ({
          month: c.month, category: c.category, budgeted: Number(c.budgeted),
        }))
        setBudgetCells(cells)
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId, selectedMonth])

  usePageBootstrap(load, setLoading)

  // ─── Derived ──────────────────────────────────────────────────────

  const currentDigest = useMemo(
    () => allDigests.find(d => d.month === selectedMonth) ?? null,
    [allDigests, selectedMonth],
  )

  const totalSpent = useMemo(
    () => monthExpenses.reduce((a, e) => a + Number(e.amount || 0), 0),
    [monthExpenses],
  )

  const opexSum = useMemo(
    () => monthExpenses.filter(e => e.expense_type === 'opex').reduce((a, e) => a + Number(e.amount || 0), 0),
    [monthExpenses],
  )

  const capexSum = useMemo(
    () => monthExpenses.filter(e => e.expense_type === 'capex').reduce((a, e) => a + Number(e.amount || 0), 0),
    [monthExpenses],
  )

  const staffSum = useMemo(
    () => monthExpenses.filter(e => e.category === 'staff').reduce((a, e) => a + Number(e.amount || 0), 0),
    [monthExpenses],
  )

  const eventsSum = useMemo(
    () => houseEvents.reduce((a, e) => a + (e.budget_cents ? Number(e.budget_cents) / 100 : 0), 0),
    [houseEvents],
  )

  const momPct = useMemo(() => {
    if (prevMonthTotal === 0) return null
    return ((totalSpent - prevMonthTotal) / prevMonthTotal) * 100
  }, [totalSpent, prevMonthTotal])

  const topExpenses = useMemo(
    () => [...monthExpenses].sort((a, b) => Number(b.amount) - Number(a.amount)).slice(0, 5),
    [monthExpenses],
  )

  const byCategory = useMemo(() => {
    const map = new Map<string, number>()
    for (const e of monthExpenses) {
      map.set(e.category, (map.get(e.category) ?? 0) + Number(e.amount || 0))
    }
    return Array.from(map.entries())
      .map(([category, value]) => ({ category, value, pct: totalSpent > 0 ? (value / totalSpent) * 100 : 0 }))
      .sort((a, b) => b.value - a.value)
  }, [monthExpenses, totalSpent])

  const monthBudgetTotal = useMemo(
    () => budgetCells.reduce((a, c) => a + c.budgeted, 0),
    [budgetCells],
  )

  const trend = useMemo(() => {
    // Last 6 months from allDigests, oldest → newest
    return [...allDigests]
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-6)
      .map(d => ({ month: d.month, total: Number(d.total_spent) }))
  }, [allDigests])

  // ─── AI Narrative ─────────────────────────────────────────────────

  const generateNarrative = async () => {
    if (!propertyId || !selectedMonth) return
    setAiLoading(true)
    setAiNarrative('')
    try {
      const res = await fetch('/api/ai/digest-narrative', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          propertyId,
          month: selectedMonth,
          context: {
            totalSpent, opex: opexSum, capex: capexSum, staff: staffSum, events: eventsSum,
            momPct, budget: monthBudgetTotal,
            topExpenses: topExpenses.map(e => ({ desc: e.description, amount: e.amount, cat: e.category })),
            byCategory: byCategory.slice(0, 5),
            eventsHeld: houseEvents.filter(e => e.status === 'completed').length,
            propertyName: currentProperty?.name,
          },
        }),
      })
      const j = await res.json().catch(() => null)
      if (j?.narrative) setAiNarrative(j.narrative)
      else setAiNarrative('Não foi possível gerar a narrativa agora. Tente de novo em um momento.')
    } catch {
      setAiNarrative('Não foi possível falar com a Nanda agora. Tente de novo em um momento.')
    } finally {
      setAiLoading(false)
    }
  }

  // ─── Render ───────────────────────────────────────────────────────

  if (loading) {
    return (
      <div>
        <Header title={t('digest.title')} />
        <div className="max-w-[1280px] mx-auto px-6 md:px-10 py-8 md:py-10 space-y-6" aria-busy="true">
          <span className="sr-only">Carregando resumo…</span>
          <div className="space-y-3">
            <div className="skeleton-shimmer h-3 w-28 rounded-full bg-bone-100" />
            <div className="skeleton-shimmer h-9 w-72 max-w-full rounded-full bg-bone-100" />
          </div>
          <div className="skeleton-shimmer h-44 rounded-[20px] bg-bone-100" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map(i => <div key={i} className="skeleton-shimmer h-24 rounded-[20px] bg-bone-100" />)}
          </div>
        </div>
      </div>
    )
  }

  if (allDigests.length === 0 && monthExpenses.length === 0) {
    return (
      <div>
        <Header title={t('digest.title')} />
        <div className="max-w-[1280px] mx-auto px-6 md:px-10 py-10">
          <div className="card-luxury">
            <EmptyState
              title="Nada a resumir ainda."
              description="Resumos aparecem quando há movimento no mês."
              meta={currentProperty?.name}
            />
          </div>
        </div>
      </div>
    )
  }

  const colorFor = (c: string) => categoryColor(c, chart.series)

  return (
    <div>
      <Header title={t('digest.title')} />
      <div className="max-w-[1280px] mx-auto px-6 md:px-10 py-8 md:py-10 space-y-6">

        {/* Title + Month picker + Export */}
        <Reveal>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="kicker mb-3">{monthLabel(selectedMonth)}</p>
              <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[28px] md:text-[34px] lg:text-mh-display-l">
                Resumo executivo
              </h1>
            </div>

            <div className="flex items-center gap-2">
              {/* Month picker */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMonthPickerOpen(v => !v)}
                  aria-expanded={monthPickerOpen}
                  aria-haspopup="listbox"
                  className="cc-btn-secondary !px-4 !py-2"
                >
                  <CalendarIcon size={14} strokeWidth={1.5} />
                  {monthLabel(selectedMonth)}
                  <ChevronDown size={14} strokeWidth={1.5} className={cn('transition-transform duration-mh-fast ease-mh', monthPickerOpen && 'rotate-180')} />
                </button>
                {monthPickerOpen && (
                  <div
                    role="listbox"
                    className="glass-strong absolute right-0 top-full mt-2 z-30 !rounded-[18px] p-1.5 min-w-[200px] animate-scale-in origin-top-right"
                  >
                    {allDigests.length === 0 && (
                      <div className="px-3 py-2 mono-label">{monthLabel(selectedMonth)}</div>
                    )}
                    {allDigests.map(d => {
                      const active = d.month === selectedMonth
                      return (
                        <button
                          key={d.month}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => { setSelectedMonth(d.month); setMonthPickerOpen(false) }}
                          className={cn(
                            'w-full flex items-center justify-between gap-3 text-left px-3 py-2 rounded-full text-sm transition-colors duration-mh-fast ease-mh hover:bg-[var(--glass-tint)]',
                            active ? 'text-sage-600 font-medium' : 'text-ink-600',
                          )}
                        >
                          {monthLabel(d.month)}
                          {active ? <Check size={13} strokeWidth={1.5} /> : null}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => { window.print() }}
                className="cc-btn-ghost !px-3.5 !py-2"
                title="Imprimir / Exportar PDF"
              >
                <Download size={14} strokeWidth={1.5} />
                <span className="hidden sm:inline">Exportar</span>
              </button>
            </div>
          </div>
        </Reveal>

        {/* HERO: total + MoM + spark */}
        <Reveal delay={0.05}>
          <div className="card-luxury p-6 md:p-8">
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6">
              <div className="flex-1 min-w-0">
                <p className="mono-label mb-3">Total do mês</p>
                <p className="font-display text-[44px] md:text-[60px] text-ink-700 leading-none tracking-[-0.03em] tabular-nums">
                  <CountUp value={totalSpent} format={formatCurrency} />
                </p>
                <div className="flex flex-wrap items-center gap-3 mt-4">
                  {momPct !== null && (
                    <span className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium',
                      momPct > 0 ? 'bg-clay-50 text-clay-600 border-clay-200' : 'bg-sage-50 text-sage-600 border-sage-200',
                    )}>
                      {momPct > 0 ? <ArrowUpRight size={12} strokeWidth={1.5} /> : <ArrowDownRight size={12} strokeWidth={1.5} />}
                      {momPct > 0 ? '+' : ''}{momPct.toFixed(1)}% vs {monthLabel(prevMonthStr(selectedMonth)).split(' ')[0].toLowerCase()}
                    </span>
                  )}
                  {monthBudgetTotal > 0 && (
                    <span className="text-xs text-ink-400">
                      <span className="font-mono tabular-nums">{((totalSpent / monthBudgetTotal) * 100).toFixed(0)}%</span> de {formatCurrency(monthBudgetTotal)} orçados
                    </span>
                  )}
                </div>
              </div>

              {/* Spark line últimos 6 meses */}
              {trend.length >= 2 && (
                <div className="flex-shrink-0 w-full md:w-[320px]">
                  <p className="mono-label mb-2 md:text-right">Últimos {trend.length} meses</p>
                  <SparkLine data={trend} highlight={selectedMonth} chart={chart} />
                </div>
              )}
            </div>
          </div>
        </Reveal>

        {/* BREAKDOWN 4 KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiCard icon={<Wallet size={14} strokeWidth={1.5} />} label="OPEX" value={opexSum} hint="Operacional do mês" tone="ink" />
          <KpiCard icon={<Hammer size={14} strokeWidth={1.5} />} label="CAPEX" value={capexSum} hint="Investimentos" tone="clay" />
          <KpiCard icon={<Users size={14} strokeWidth={1.5} />} label="Equipe" value={staffSum} hint="Folha do mês" tone="sage" />
          <KpiCard icon={<PartyPopper size={14} strokeWidth={1.5} />} label="Eventos" value={eventsSum} hint={`${houseEvents.length} no mês`} tone="ink" />
        </div>

        {/* GRID — Top 5 | Categoria */}
        <Reveal delay={0.1} className="grid grid-cols-1 lg:grid-cols-2 gap-4">

          {/* Top 5 */}
          <section className="card-luxury p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[20px] leading-tight tracking-[-0.015em] text-ink-700">Top 5 despesas</h2>
              <Link href="/owner/financial" className="group text-xs text-sage-600 hover:text-sage-500 flex items-center gap-1 transition-colors">
                Ver todas <ChevronRight size={12} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
              </Link>
            </div>
            {topExpenses.length === 0 ? (
              <p className="mono-label py-4">Sem despesas no mês</p>
            ) : (
              <ol className="space-y-1">
                {topExpenses.map((e, i) => (
                  <li key={e.id} className="flex items-center gap-3 py-2.5 border-b border-bone-200 last:border-0">
                    <span className="num text-ink-300 text-lg w-6 text-right tabular-nums">{String(i + 1).padStart(2, '0')}</span>
                    <span
                      className="w-1.5 h-8 rounded-full flex-shrink-0"
                      style={{ background: colorFor(e.category) }}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-ink-700 truncate font-medium">{e.description || categoryLabel(e.category)}</p>
                      <p className="text-[11px] text-ink-400 mt-0.5">
                        {categoryLabel(e.category)}
                        {e.supplier_name ? <> · {e.supplier_name}</> : null}
                        {e.expense_type === 'capex' && <span className="ml-1.5 px-1.5 py-0.5 rounded-full border border-clay-200 bg-clay-50 text-clay-600 font-mono text-[9px] uppercase tracking-[0.08em]">CAPEX</span>}
                      </p>
                    </div>
                    <p className="font-display text-[17px] text-ink-700 tabular-nums flex-shrink-0">
                      {formatCurrency(Number(e.amount))}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* By Category — Donut */}
          <section className="card-luxury p-6">
            <h2 className="font-display text-[20px] leading-tight tracking-[-0.015em] text-ink-700 mb-4">Por categoria</h2>
            {byCategory.length === 0 ? (
              <p className="mono-label py-4">Sem dados</p>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center gap-5">
                <Donut data={byCategory} size={148} colorFor={colorFor} chart={chart} />
                <ul className="flex-1 min-w-0 space-y-2 w-full">
                  {byCategory.slice(0, 7).map(c => (
                    <li key={c.category} className="flex items-center gap-2 text-xs">
                      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: colorFor(c.category) }} />
                      <span className="text-ink-600 flex-1 truncate">{categoryLabel(c.category)}</span>
                      <span className="font-mono text-[11px] text-ink-400 tabular-nums">{c.pct.toFixed(0)}%</span>
                      <span className="text-ink-700 tabular-nums font-medium w-24 text-right">{formatCurrency(c.value)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </Reveal>

        {/* Eventos do mês */}
        {houseEvents.length > 0 && (
          <section className="card-luxury p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[20px] leading-tight tracking-[-0.015em] text-ink-700">Eventos do mês</h2>
              <Link href="/manager/events" className="group text-xs text-sage-600 hover:text-sage-500 flex items-center gap-1 transition-colors">
                Ver todos <ChevronRight size={12} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
              </Link>
            </div>
            <ul className="space-y-1">
              {houseEvents.map(e => (
                <li key={e.id} className="flex items-center gap-3 py-2.5 border-b border-bone-200 last:border-0">
                  <div className="w-10 h-10 rounded-full bg-sage-50 border border-sage-200 flex items-center justify-center flex-shrink-0">
                    <PartyPopper size={16} strokeWidth={1.5} className="text-sage-600" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-ink-700 font-medium truncate">{e.title}</p>
                    <p className="text-[11px] text-ink-400 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                      <span className="font-mono">{new Date(e.start_time).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</span>
                      <span>·</span>
                      <span>{(e.confirmed_guest_count ?? e.expected_guest_count)} convidados</span>
                      <span>·</span>
                      <span className={cn(
                        'px-1.5 py-0.5 rounded-full border font-mono text-[9px] uppercase tracking-[0.08em]',
                        e.status === 'completed' ? 'bg-sage-50 text-sage-600 border-sage-200' : 'bg-bone-100 text-ink-500 border-bone-200',
                      )}>
                        {e.status === 'completed' ? 'Realizado' : e.status === 'planned' ? 'Planejado' : e.status}
                      </span>
                    </p>
                  </div>
                  {e.budget_cents && (
                    <p className="font-display text-[17px] text-ink-700 tabular-nums flex-shrink-0">
                      {formatCurrency(Number(e.budget_cents) / 100)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Highlights (saving/overrun/capex) */}
        {currentDigest && currentDigest.highlights && currentDigest.highlights.length > 0 && (
          <section>
            <h2 className="kicker mb-3 px-1">Destaques</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {currentDigest.highlights.map((h, i) => (
                <HighlightCard key={i} h={h} />
              ))}
            </div>
          </section>
        )}

        {/* AI Narrative */}
        <section className="cc-card-agora p-6">
          <div className="flex items-start gap-3 mb-3">
            <div className="w-10 h-10 rounded-full bg-sage-500 flex items-center justify-center flex-shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
              <Sparkles size={16} strokeWidth={1.5} className="text-bone-50" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="kicker mb-1">Nanda · IA</p>
              <h2 className="font-display text-[20px] leading-tight tracking-[-0.015em] text-ink-700">Narrativa do mês</h2>
            </div>
            {!aiNarrative && !aiLoading && (
              <button
                type="button"
                onClick={generateNarrative}
                className="cc-btn-primary !px-4 !py-2 !text-xs"
              >
                <Sparkles size={12} strokeWidth={1.5} />
                Gerar
              </button>
            )}
          </div>

          {aiLoading && (
            <div className="space-y-2 py-2" aria-live="polite">
              <p className="flex items-center gap-2 text-sm text-ink-400">
                <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                Nanda está lendo o mês inteiro…
              </p>
              <div className="skeleton-shimmer h-3 w-full rounded-full bg-bone-100" />
              <div className="skeleton-shimmer h-3 w-11/12 rounded-full bg-bone-100" />
              <div className="skeleton-shimmer h-3 w-3/4 rounded-full bg-bone-100" />
            </div>
          )}

          {aiNarrative && (
            <p className="text-[15px] text-ink-600 leading-relaxed whitespace-pre-line animate-fade-in">
              {aiNarrative}
            </p>
          )}

          {!aiLoading && !aiNarrative && (
            <p className="text-xs text-ink-400 mt-1 leading-relaxed">
              Análise de 150 palavras sobre o mês: saúde financeira, sinais de risco e sugestões.
            </p>
          )}
        </section>

        {/* Generated meta */}
        {currentDigest && (
          <p className="mono-label text-center pt-2 inline-flex w-full items-center justify-center gap-1.5">
            Resumo gerado em {new Date(currentDigest.generated_at).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })}
            <span>·</span>
            <Building2 size={11} strokeWidth={1.5} />
            {currentProperty?.name}
          </p>
        )}
      </div>
    </div>
  )
}

// ─── KpiCard ────────────────────────────────────────────────────────

function KpiCard({
  icon, label, value, hint, tone = 'ink',
}: {
  icon: React.ReactNode
  label: string
  value: number
  hint?: string
  tone?: 'ink' | 'sage' | 'clay'
}) {
  const toneStyles: Record<string, string> = {
    ink: 'bg-bone-100 text-ink-500',
    sage: 'bg-sage-50 text-sage-600',
    clay: 'bg-clay-50 text-clay-600',
  }
  return (
    <div className="card-luxury p-5">
      <div className="flex items-center gap-2 mb-3">
        <span className={cn('inline-flex h-7 w-7 items-center justify-center rounded-full', toneStyles[tone])}>{icon}</span>
        <span className="kicker">{label}</span>
      </div>
      <p className="font-display text-[22px] md:text-[26px] text-ink-700 tabular-nums leading-none tracking-[-0.02em]">
        <CountUp value={value} format={formatCurrency} />
      </p>
      {hint && <p className="text-[11px] text-ink-400 mt-2">{hint}</p>}
    </div>
  )
}

type Chart = ReturnType<typeof useChartColors>

// ─── SparkLine ──────────────────────────────────────────────────────

function SparkLine({ data, highlight, chart }: { data: { month: string; total: number }[]; highlight: string; chart: Chart }) {
  const w = 320
  const h = 80
  const pad = 8
  const vals = data.map(d => d.total)
  const max = Math.max(...vals, 1)
  const min = Math.min(...vals, 0)
  const range = max - min || 1
  const step = (w - pad * 2) / Math.max(data.length - 1, 1)

  const points = data.map((d, i) => {
    const x = pad + i * step
    const y = pad + (h - pad * 2) * (1 - (d.total - min) / range)
    return { x, y, d }
  })

  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
  const area = `${path} L ${points[points.length - 1].x.toFixed(1)} ${h - pad} L ${pad} ${h - pad} Z`

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="w-full h-auto" role="img" aria-label={`Total mensal, últimos ${data.length} meses`}>
      <defs>
        <linearGradient id="sparkfill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={chart.verdigris} stopOpacity="0.22" />
          <stop offset="100%" stopColor={chart.verdigris} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#sparkfill)" />
      <path d={path} fill="none" stroke={chart.verdigris} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {points.map((p, i) => (
        <g key={i}>
          <title>{`${p.d.month} · ${formatCurrency(p.d.total)}`}</title>
          <circle
            cx={p.x} cy={p.y} r={p.d.month === highlight ? 4.5 : 2.5}
            fill={p.d.month === highlight ? chart.ember : chart.verdigris}
            stroke={chart.surface} strokeWidth={p.d.month === highlight ? 2 : 1}
          />
        </g>
      ))}
      {/* X labels */}
      {points.map((p, i) => (
        <text
          key={i} x={p.x} y={h - 1} textAnchor="middle"
          className="font-mono"
          style={{ fontSize: 8, fill: chart.textMuted }}
        >
          {p.d.month.split('-')[1]}/{p.d.month.split('-')[0].slice(2)}
        </text>
      ))}
    </svg>
  )
}

// ─── Donut ──────────────────────────────────────────────────────────

function Donut({
  data, size = 140, colorFor, chart,
}: {
  data: { category: string; value: number; pct: number }[]
  size?: number
  colorFor: (c: string) => string
  chart: Chart
}) {
  const cx = size / 2
  const cy = size / 2
  const r = size / 2 - 8
  const inner = r * 0.62
  const total = data.reduce((a, d) => a + d.value, 0) || 1

  let acc = 0
  const arcs = data.map(d => {
    const startAngle = (acc / total) * Math.PI * 2 - Math.PI / 2
    acc += d.value
    const endAngle = (acc / total) * Math.PI * 2 - Math.PI / 2
    const large = endAngle - startAngle > Math.PI ? 1 : 0
    const x1 = cx + r * Math.cos(startAngle)
    const y1 = cy + r * Math.sin(startAngle)
    const x2 = cx + r * Math.cos(endAngle)
    const y2 = cy + r * Math.sin(endAngle)
    const xi1 = cx + inner * Math.cos(endAngle)
    const yi1 = cy + inner * Math.sin(endAngle)
    const xi2 = cx + inner * Math.cos(startAngle)
    const yi2 = cy + inner * Math.sin(startAngle)
    const path = `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} L ${xi1.toFixed(1)} ${yi1.toFixed(1)} A ${inner} ${inner} 0 ${large} 0 ${xi2.toFixed(1)} ${yi2.toFixed(1)} Z`
    return { path, fill: colorFor(d.category), key: d.category, label: `${categoryLabel(d.category)} · ${d.pct.toFixed(0)}%` }
  })

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="flex-shrink-0 self-center" role="img" aria-label={`${data.length} categorias`}>
      {arcs.map(a => (
        <path key={a.key} d={a.path} fill={a.fill} stroke={chart.surface} strokeWidth={2} strokeLinejoin="round">
          <title>{a.label}</title>
        </path>
      ))}
      <text x={cx} y={cy - 2} textAnchor="middle" className="font-display" style={{ fontSize: 20, fill: chart.text, fontWeight: 400 }}>
        {data.length}
      </text>
      <text x={cx} y={cy + 13} textAnchor="middle" className="font-mono" style={{ fontSize: 8, fill: chart.textMuted, textTransform: 'uppercase', letterSpacing: '0.12em' }}>
        categorias
      </text>
    </svg>
  )
}

// ─── HighlightCard ──────────────────────────────────────────────────

function HighlightCard({ h }: { h: { type: string; title: string; amount?: number; context?: string } }) {
  const cfg: Record<string, { label: string; icon: React.ReactNode; chip: string }> = {
    saving: {
      label: 'Maior economia',
      icon: <TrendingDown size={13} strokeWidth={1.5} />,
      chip: 'bg-sage-50 text-sage-600 border-sage-200',
    },
    overrun: {
      label: 'Maior estouro',
      icon: <TrendingUp size={13} strokeWidth={1.5} />,
      chip: 'bg-clay-50 text-clay-600 border-clay-200',
    },
    capex_milestone: {
      label: 'CAPEX concluído',
      icon: <Hammer size={13} strokeWidth={1.5} />,
      chip: 'bg-ink-500/10 text-ink-600 border-ink-500/15',
    },
  }
  const c = cfg[h.type] ?? cfg.saving
  return (
    <div className="card-luxury p-5">
      <div className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 mb-3', c.chip)}>
        {c.icon}
        <span className="font-mono text-[10px] uppercase tracking-[0.12em]">{c.label}</span>
      </div>
      <p className="text-sm text-ink-700 font-medium">{h.title}</p>
      {h.amount !== undefined && (
        <p className="font-display text-[22px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums mt-2">
          {formatCurrency(h.amount)}
        </p>
      )}
      {h.context && <p className="text-[11.5px] text-ink-400 mt-2 leading-relaxed">{h.context}</p>}
    </div>
  )
}
