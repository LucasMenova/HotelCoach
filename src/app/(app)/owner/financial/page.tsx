'use client'

/**
 * /owner/financial — visão financeira do dono, só com dados do banco.
 *
 * Antes: lia DataContext, que cai em mocks para IDs legados, e o card
 * mostrava "X% abaixo do mês passado" mesmo quando o gasto subia.
 * Agora:
 *   · owner_financial_overview — gasto do mês (opex/capex), mês anterior,
 *     variação com sinal, orçamento do mês, categorias e tendência 6 meses
 *   · capex_projects / expenses / occupancy_log direto da RLS
 *   · annual_budget_approve — aprovação do orçamento anual (só dono)
 */
import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import { XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LineChart, Line } from 'recharts'
import { TrendingDown, TrendingUp, Minus, ArrowRight, Check } from 'lucide-react'
import toast from 'react-hot-toast'
import { formatCurrency, getBcpLocaleNow, cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useChartColors } from '@/lib/useChartColors'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { capexMapper, expenseMapper, occupancyMapper } from '@/lib/db-mappers'
import type { CapexProject, Expense, MonthlyBudget, OccupancyLog } from '@/lib/types'
import { CapexProjectCard } from '@/components/financial/CapexProjectCard'
import { CapexProjectDetail } from '@/components/financial/CapexProjectDetail'
import { IntelligenceTab } from '@/components/financial/IntelligenceTab'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { Reveal, CountUp } from '@/components/fx/Motion'

type Overview = {
  ok: boolean
  month: string
  opex: number
  capex: number
  total: number
  previous_total: number
  change_pct: number | null
  budget: number
  categories: Array<{ category: string; spent: number; budgeted: number }>
  trend: Array<{ month: string; value: number }>
  annual: { id: string; year: number; status: 'draft' | 'pending_approval' | 'approved'; approved_by_name: string | null; total: number } | null
  is_owner: boolean
}

export default function OwnerFinancialPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const chartColors = useChartColors()
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Overview | null>(null)
  const [capexProjects, setCapexProjects] = useState<CapexProject[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [occupancy, setOccupancy] = useState<OccupancyLog[]>([])
  const [selectedCapexId, setSelectedCapexId] = useState<string | null>(null)
  const [approving, setApproving] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const since = new Date()
      since.setMonth(since.getMonth() - 6, 1)
      const [ov, cap, exp, occ] = await Promise.all([
        supabase.rpc('owner_financial_overview', { p_property_id: propertyId, p_month: null }),
        supabase.from('capex_projects').select('*').eq('property_id', propertyId).order('start_date', { ascending: false }),
        supabase.from('expenses').select('*').eq('property_id', propertyId).gte('date', since.toISOString()).order('date', { ascending: false }).limit(1000),
        supabase.from('occupancy_log').select('*').eq('property_id', propertyId).gte('date', since.toISOString().slice(0, 10)),
      ])
      if (!ov.error && (ov.data as Overview | null)?.ok) setData(ov.data as Overview)
      setCapexProjects((cap.data ?? []).map(r => capexMapper.fromDb(r as Record<string, unknown>)))
      setExpenses((exp.data ?? []).map(r => expenseMapper.fromDb(r as Record<string, unknown>)))
      setOccupancy((occ.data ?? []).map(r => occupancyMapper.fromDb(r as Record<string, unknown>)))
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const monthlyBudget: MonthlyBudget | null = useMemo(() => data ? {
    month: data.month.slice(0, 7),
    categories: data.categories.map(c => ({ category: c.category, budgeted: Number(c.budgeted), spent: Number(c.spent) })),
    total: Number(data.budget),
    totalSpent: Number(data.total),
  } : null, [data])

  const selectedProject = capexProjects.find(p => p.id === selectedCapexId) ?? null
  const monthLabel = new Date((data?.month ?? new Date().toISOString().slice(0, 10)) + 'T12:00:00')
    .toLocaleDateString(getBcpLocaleNow(), { month: 'long', year: 'numeric' })

  async function approveAnnual() {
    if (!data?.annual) return
    const ok = await confirm({
      title: tt('ownerFin.approveTitle', `Aprovar o orçamento de ${data.annual.year}?`),
      description: tt('ownerFin.approveDesc', `Total de ${formatCurrency(data.annual.total)}. O gerente passa a usar estes valores como referência mensal.`),
      confirmLabel: t('annual.approve'),
    })
    if (!ok) return
    setApproving(true)
    try {
      const { data: r, error } = await supabase.rpc('annual_budget_approve', { p_budget_id: data.annual.id })
      if (error || !(r as { ok: boolean } | null)?.ok) {
        toast.error(tt('ownerFin.approveError', 'Não foi possível aprovar. Tente de novo em um momento.'))
        return
      }
      toast.success(t('annual.approved'))
      await load()
    } finally {
      setApproving(false)
    }
  }

  if (loading && !data) {
    return (
      <div>
        <Header title={t('financial.title')} />
        <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6" aria-busy="true">
          <div className="h-10 w-72 rounded-full skeleton-shimmer" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">{[0, 1, 2].map(i => <div key={i} className="h-40 rounded-[14px] skeleton-shimmer" />)}</div>
        </div>
      </div>
    )
  }

  const total = Number(data?.total ?? 0)
  const budget = Number(data?.budget ?? 0)
  const available = budget - total
  const change = data?.change_pct
  const changeTone = change == null || change === 0 ? 'neutral' : change > 0 ? 'up' : 'down'

  return (
    <div>
      <Header title={t('financial.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <Reveal>
          <header>
            <p className="kicker mb-3">{t('financial.title')} · {monthLabel}</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[28px] md:text-[34px] lg:text-mh-display-l">
              {t('ownerFinancial.title')}
            </h1>
          </header>
        </Reveal>

        {!data ? (
          <div className="card-luxury"><EmptyState title={tt('ownerFin.loadError', 'Não foi possível carregar o financeiro.')} meta={tt('ownerFin.retry', 'tente de novo em um momento')} /></div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Link href="/manager/financial" className="card-luxury p-6 block hover:border-sage-300/60 group">
                <p className="mono-label mb-3">{t('financial.totalSpent')}</p>
                <p className="font-display text-ink-700 leading-none tracking-[-0.025em] text-[30px] md:text-[34px] tabular-nums">
                  <CountUp value={total} format={formatCurrency} />
                </p>
                <div className="mt-4 pt-3 border-t border-bone-200 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-400">{t('financial.operation')}</span>
                    <span className="text-ink-700 font-medium tabular-nums">{formatCurrency(Number(data.opex))}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-400">{t('financial.investments')}</span>
                    <span className="text-ink-700 font-medium tabular-nums">{formatCurrency(Number(data.capex))}</span>
                  </div>
                </div>
                <div className="flex items-center justify-between mt-4">
                  <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium',
                    changeTone === 'down' ? 'border-status-ready-border bg-status-ready-soft text-status-ready-text'
                      : changeTone === 'up' ? 'border-status-attention-border bg-status-attention-soft text-status-attention-text'
                      : 'border-bone-300 bg-bone-100 text-ink-500')}>
                    {changeTone === 'down' ? <TrendingDown size={13} strokeWidth={1.5} />
                      : changeTone === 'up' ? <TrendingUp size={13} strokeWidth={1.5} />
                      : <Minus size={13} strokeWidth={1.5} />}
                    {change == null
                      ? tt('ownerFin.noPrevious', 'sem gasto no mês passado')
                      : change === 0
                        ? tt('ownerFin.sameAsLast', 'igual ao mês passado')
                        : `${Math.abs(change).toFixed(0)}% ${change > 0 ? tt('ownerFin.aboveLast', 'acima do mês passado') : t('ownerFinancial.belowLastMonth')}`}
                  </span>
                  <ArrowRight size={14} strokeWidth={1.5} className="text-ink-300 transition duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-sage-600" />
                </div>
              </Link>
              <div className="card-luxury p-6">
                <p className="mono-label mb-3">{t('financial.monthlyBudget')}</p>
                <p className="font-display text-ink-700 leading-none tracking-[-0.025em] text-[30px] md:text-[34px] tabular-nums">
                  {budget > 0 ? <CountUp value={budget} format={formatCurrency} /> : '—'}
                </p>
                <div className="mt-4 h-1.5 rounded-full bg-bone-100 overflow-hidden">
                  <div
                    className={cn('h-full rounded-full transition-[width] duration-mh-slow ease-mh',
                      budget > 0 && total > budget ? 'bg-mh-alert-critical' : budget > 0 && total / budget > 0.8 ? 'bg-clay-400' : 'bg-sage-500')}
                    style={{ width: `${budget > 0 ? Math.min((total / budget) * 100, 100) : 0}%` }}
                  />
                </div>
                <p className="text-xs text-ink-400 mt-3">
                  {budget > 0 ? t('ownerFinancial.monthRef') : tt('ownerFin.noBudget', 'Sem orçamento cadastrado para o mês.')}
                </p>
              </div>
              <div className="cc-card-agora p-6">
                <p className="mono-label mb-3">{t('financial.availableBalance')}</p>
                <p className={cn('font-display leading-none tracking-[-0.025em] text-[30px] md:text-[34px] tabular-nums', available < 0 ? 'text-status-alert' : 'text-sage-600')}>
                  {budget > 0 ? <CountUp value={available} format={formatCurrency} /> : '—'}
                </p>
                <p className="text-xs text-ink-400 mt-3">
                  <span className="font-mono tabular-nums">{budget > 0 ? ((available / budget) * 100).toFixed(0) : 0}%</span> {t('ownerFinancial.ofBudget')}
                </p>
              </div>
            </div>

            <Reveal delay={0.05}>
              <section className="card-luxury p-6">
                <p className="kicker mb-1">{t('financial.monthlyBudget')}</p>
                <h2 className="font-display text-[22px] leading-tight tracking-[-0.02em] text-ink-700 mb-5">{t('financial.byCategory')}</h2>
                {data.categories.length === 0 ? (
                  <EmptyState title={tt('ownerFin.noExpenses', 'Nenhuma despesa no mês.')} className="py-6" />
                ) : (
                  <div className="space-y-4">
                    {data.categories.map(cat => {
                      const budgeted = Number(cat.budgeted)
                      const spent = Number(cat.spent)
                      const pct = budgeted > 0 ? (spent / budgeted) * 100 : null
                      const over = pct != null && pct > 100
                      return (
                        <div key={cat.category}>
                          <div className="flex items-center justify-between text-sm mb-1.5">
                            <span className="text-ink-600 font-medium">{cat.category}</span>
                            <div className="flex items-center gap-3">
                              <span className="text-ink-500 tabular-nums">{formatCurrency(spent)}</span>
                              <span className={cn('font-mono text-[11px] font-medium tabular-nums w-14 text-right',
                                pct == null ? 'text-ink-400' : over ? 'text-status-alert' : pct > 80 ? 'text-status-attention' : 'text-sage-600')}>
                                {pct == null ? tt('ownerFin.noBudgetShort', 's/ orç.') : `${pct.toFixed(0)}%`}
                              </span>
                            </div>
                          </div>
                          <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden">
                            <div className={cn('h-full rounded-full transition-[width] duration-mh-slow ease-mh',
                              over ? 'bg-mh-alert-critical' : pct != null && pct > 80 ? 'bg-clay-400' : 'bg-sage-500')}
                              style={{ width: `${pct == null ? 100 : Math.min(pct, 100)}%`, opacity: pct == null ? 0.35 : 1 }} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            </Reveal>

            {data.annual && (
              <Reveal delay={0.1}>
                <section className={data.annual.status === 'pending_approval' ? 'cc-card-agora p-6' : 'card-luxury p-6'}>
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div>
                      <p className="kicker mb-2">{t('annual.summaryOwner')} · <span className="tabular-nums">{data.annual.year}</span></p>
                      <p className="font-display text-ink-700 leading-none tracking-[-0.025em] text-[30px] md:text-[34px] tabular-nums">
                        <CountUp value={Number(data.annual.total)} format={formatCurrency} />
                      </p>
                      <p className="text-xs text-ink-500 mt-2">
                        {t(`annual.status.${data.annual.status}`)}
                        {data.annual.approved_by_name ? ` · ${data.annual.approved_by_name}` : ''}
                      </p>
                      {data.annual.status === 'pending_approval' && (
                        <p className="text-xs text-status-attention-text mt-1.5">{t('annual.pendingApprovalNote')}</p>
                      )}
                    </div>
                    <div className="flex flex-col gap-2 items-stretch">
                      {data.annual.status === 'pending_approval' && data.is_owner && (
                        <button type="button" onClick={approveAnnual} disabled={approving} className="cc-btn-primary !px-4 !py-2 !text-xs">
                          <Check size={14} strokeWidth={1.5} /> {t('annual.approve')}
                        </button>
                      )}
                      <Link href="/manager/financial" className="cc-btn-secondary !px-4 !py-2 !text-xs">{t('annual.viewAnnualTab')}</Link>
                    </div>
                  </div>
                </section>
              </Reveal>
            )}

            {monthlyBudget && (
              <IntelligenceTab expenses={expenses} occupancy={occupancy} budget={monthlyBudget} ownerView />
            )}

            {capexProjects.length > 0 && (
              <div>
                {selectedProject ? (
                  <CapexProjectDetail project={selectedProject} expenses={expenses} onBack={() => setSelectedCapexId(null)} readOnly />
                ) : (
                  <>
                    <div className="flex items-end justify-between mb-4">
                      <div>
                        <p className="kicker mb-1">{t('financial.capex')}</p>
                        <h2 className="font-display text-[22px] leading-tight tracking-[-0.02em] text-ink-700">{t('financial.investments')}</h2>
                      </div>
                      <span className="mono-label tabular-nums">{capexProjects.length}</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {capexProjects.map(project => (
                        <CapexProjectCard key={project.id} project={project} expenses={expenses} onClick={() => setSelectedCapexId(project.id)} />
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            <section className="card-luxury p-6">
              <p className="kicker mb-1">{t('financial.totalSpent')}</p>
              <h2 className="font-display text-[22px] leading-tight tracking-[-0.02em] text-ink-700 mb-5">{t('financial.trend')}</h2>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false} tickFormatter={v => `R$${(v / 1000).toFixed(0)}k`} width={56} />
                    <Tooltip
                      cursor={{ stroke: chartColors.grid, strokeWidth: 1 }}
                      formatter={(value: number) => formatCurrency(value)}
                      labelStyle={{ color: chartColors.tooltipText, fontWeight: 500 }}
                      itemStyle={{ color: chartColors.tooltipText }}
                      contentStyle={{ borderRadius: 14, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, boxShadow: chartColors.tooltipShadow }}
                    />
                    <Line type="monotone" dataKey="value" stroke={chartColors.sage} strokeWidth={2}
                      dot={{ fill: chartColors.sage, stroke: chartColors.surface, strokeWidth: 2, r: 4 }}
                      activeDot={{ r: 6, fill: chartColors.ember, stroke: chartColors.surface, strokeWidth: 2 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>
          </>
        )}
      </div>
      <ConfirmHost />
    </div>
  )
}
