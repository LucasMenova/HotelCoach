'use client'

import { useState } from 'react'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import { XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LineChart, Line } from 'recharts'
import { formatCurrency, getBcpLocaleNow } from '@/lib/utils'
import { TrendingDown, ArrowRight, ArrowLeft, Check } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { useChartColors } from '@/lib/useChartColors'
import { CapexProjectCard } from '@/components/financial/CapexProjectCard'
import { CapexProjectDetail } from '@/components/financial/CapexProjectDetail'
import { IntelligenceTab } from '@/components/financial/IntelligenceTab'
import { AnnualTab } from '@/components/financial/AnnualTab'
import { Reveal, CountUp } from '@/components/fx/Motion'
import toast from 'react-hot-toast'

export default function OwnerFinancialPage() {
  const { t } = useTheme()
  const chartColors = useChartColors()
  const { expenseList, capexProjects, occupancy, annualBudget, updateAnnualBudget, monthlyBudgetData, monthlyTrendData } = useData()
  const monthlyBudget = monthlyBudgetData
  const monthlyTrend = monthlyTrendData
  const [showAnnualDetail, setShowAnnualDetail] = useState(false)
  const [selectedCapexId, setSelectedCapexId] = useState<string | null>(null)
  const selectedProject = capexProjects.find(p => p.id === selectedCapexId) || null
  const topCategories = [...(monthlyBudget?.categories || [])]
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 5)

  const opexSpent = expenseList.filter(e => e.expenseType === 'opex').reduce((s, e) => s + e.amount, 0)
  const capexSpent = expenseList.filter(e => e.expenseType === 'capex').reduce((s, e) => s + e.amount, 0)
  const totalSpent = opexSpent + capexSpent
  const budget = monthlyBudget?.total || 0
  const lastMonth = monthlyTrend.length >= 2 ? monthlyTrend[monthlyTrend.length - 2].value : totalSpent
  const diff = lastMonth > 0 ? ((totalSpent - lastMonth) / lastMonth * 100) : 0
  const monthLabel = new Date().toLocaleDateString(getBcpLocaleNow(), { month: 'long', year: 'numeric' })
  const available = budget - totalSpent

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

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link href="/manager/financial" className="card-luxury p-6 block hover:border-sage-300/60 group">
            <p className="mono-label mb-3">{t('financial.totalSpent')}</p>
            <p className="font-display text-ink-700 leading-none tracking-[-0.025em] text-[30px] md:text-[34px] tabular-nums">
              <CountUp value={totalSpent} format={formatCurrency} />
            </p>
            <div className="mt-4 pt-3 border-t border-bone-200 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-ink-400">{t('financial.operation')}</span>
                <span className="text-ink-700 font-medium tabular-nums">{formatCurrency(opexSpent)}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-ink-400">{t('financial.investments')}</span>
                <span className="text-ink-700 font-medium tabular-nums">{formatCurrency(capexSpent)}</span>
              </div>
            </div>
            <div className="flex items-center justify-between mt-4">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-status-ready-border bg-status-ready-soft px-2.5 py-1 text-[11.5px] font-medium text-status-ready-text">
                <TrendingDown size={13} strokeWidth={1.5} />
                {Math.abs(diff).toFixed(0)}% {t('ownerFinancial.belowLastMonth')}
              </span>
              <ArrowRight size={14} strokeWidth={1.5} className="text-ink-300 transition duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-sage-600" />
            </div>
          </Link>
          <div className="card-luxury p-6">
            <p className="mono-label mb-3">{t('financial.monthlyBudget')}</p>
            <p className="font-display text-ink-700 leading-none tracking-[-0.025em] text-[30px] md:text-[34px] tabular-nums">
              <CountUp value={budget} format={formatCurrency} />
            </p>
            <div className="mt-4 h-1.5 rounded-full bg-bone-100 overflow-hidden">
              <div
                className={`h-full rounded-full transition-[width] duration-mh-slow ease-mh ${budget > 0 && totalSpent > budget ? 'bg-mh-alert-critical' : budget > 0 && totalSpent / budget > 0.8 ? 'bg-clay-400' : 'bg-sage-500'}`}
                style={{ width: `${budget > 0 ? Math.min((totalSpent / budget) * 100, 100) : 0}%` }}
              />
            </div>
            <p className="text-xs text-ink-400 mt-3">{t('ownerFinancial.monthRef')}</p>
          </div>
          <div className="cc-card-agora p-6">
            <p className="mono-label mb-3">{t('financial.availableBalance')}</p>
            <p className={`font-display leading-none tracking-[-0.025em] text-[30px] md:text-[34px] tabular-nums ${available < 0 ? 'text-status-alert' : 'text-sage-600'}`}>
              <CountUp value={available} format={formatCurrency} />
            </p>
            <p className="text-xs text-ink-400 mt-3">
              <span className="font-mono tabular-nums">{budget > 0 ? ((available / budget) * 100).toFixed(0) : 0}%</span> {t('ownerFinancial.ofBudget')}
            </p>
          </div>
        </div>

        {/* Category Breakdown */}
        <Reveal delay={0.05}>
          <section className="card-luxury p-6">
            <p className="kicker mb-1">{t('financial.monthlyBudget')}</p>
            <h2 className="font-display text-[22px] leading-tight tracking-[-0.02em] text-ink-700 mb-5">{t('financial.byCategory')}</h2>
            <div className="space-y-4">
              {(monthlyBudget?.categories || []).map(cat => {
                const pct = (cat.spent / cat.budgeted) * 100
                const over = pct > 100
                return (
                  <div key={cat.category}>
                    <div className="flex items-center justify-between text-sm mb-1.5">
                      <span className="text-ink-600 font-medium">{cat.category}</span>
                      <div className="flex items-center gap-3">
                        <span className="text-ink-500 tabular-nums">{formatCurrency(cat.spent)}</span>
                        <span className={`font-mono text-[11px] font-medium tabular-nums w-10 text-right ${over ? 'text-status-alert' : pct > 80 ? 'text-status-attention' : 'text-sage-600'}`}>
                          {pct.toFixed(0)}%
                        </span>
                      </div>
                    </div>
                    <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-mh-slow ease-mh ${over ? 'bg-mh-alert-critical' : pct > 80 ? 'bg-clay-400' : 'bg-sage-500'}`}
                        style={{ width: `${Math.min(pct, 100)}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        </Reveal>

        {/* Annual summary card + approval */}
        {annualBudget && !showAnnualDetail && (
          <Reveal delay={0.1}>
            <section className={annualBudget.status === 'pending_approval' ? 'cc-card-agora p-6' : 'card-luxury p-6'}>
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <p className="kicker mb-2">
                    {t('annual.summaryOwner')} · <span className="tabular-nums">{annualBudget.year}</span>
                  </p>
                  <p className="font-display text-ink-700 leading-none tracking-[-0.025em] text-[30px] md:text-[34px] tabular-nums">
                    <CountUp
                      value={annualBudget.months.reduce((s, m) => s + m.categories.reduce((a, c) => a + c.budgeted, 0), 0)}
                      format={formatCurrency}
                    />
                  </p>
                  <p className="text-xs text-ink-500 mt-2">
                    {t(`annual.status.${annualBudget.status}`)}
                  </p>
                  {annualBudget.status === 'pending_approval' && (
                    <p className="text-xs text-status-attention-text mt-1.5">{t('annual.pendingApprovalNote')}</p>
                  )}
                </div>
                <div className="flex flex-col gap-2 items-stretch">
                  {annualBudget.status === 'pending_approval' && (
                    <button
                      type="button"
                      onClick={() => { updateAnnualBudget({ status: 'approved', approvedBy: 'thiago' }); toast.success(t('annual.approved')) }}
                      className="cc-btn-primary !px-4 !py-2 !text-xs"
                    >
                      <Check size={14} strokeWidth={1.5} /> {t('annual.approve')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAnnualDetail(true)}
                    className="cc-btn-secondary !px-4 !py-2 !text-xs"
                  >
                    {t('annual.viewAnnualTab')}
                  </button>
                </div>
              </div>
            </section>
          </Reveal>
        )}
        {showAnnualDetail && annualBudget && (
          <div className="animate-slide-up">
            <button
              type="button"
              onClick={() => setShowAnnualDetail(false)}
              className="group cc-btn-ghost !px-3 !py-1.5 !text-xs mb-3 -ml-1"
            >
              <ArrowLeft size={13} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
              {t('financial.title')}
            </button>
            <AnnualTab canApprove />
          </div>
        )}

        {/* Intelligence (exec view: alerts + month projection) */}
        {monthlyBudget && (
          <IntelligenceTab
            expenses={expenseList}
            occupancy={occupancy}
            budget={monthlyBudget}
            ownerView
          />
        )}

        {/* Investments (read-only for owner) */}
        {capexProjects.length > 0 && (
          <div>
            {selectedProject ? (
              <CapexProjectDetail
                project={selectedProject}
                expenses={expenseList}
                onBack={() => setSelectedCapexId(null)}
                readOnly
              />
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
                    <CapexProjectCard
                      key={project.id}
                      project={project}
                      expenses={expenseList}
                      onClick={() => setSelectedCapexId(project.id)}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Trend Chart */}
        <section className="card-luxury p-6">
          <p className="kicker mb-1">{t('financial.totalSpent')}</p>
          <h2 className="font-display text-[22px] leading-tight tracking-[-0.02em] text-ink-700 mb-5">{t('financial.trend')}</h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyTrend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false} tickFormatter={v => `R$${(v/1000).toFixed(0)}k`} width={56} />
                <Tooltip
                  cursor={{ stroke: chartColors.grid, strokeWidth: 1 }}
                  formatter={(value: number) => formatCurrency(value)}
                  labelStyle={{ color: chartColors.tooltipText, fontWeight: 500 }}
                  itemStyle={{ color: chartColors.tooltipText }}
                  contentStyle={{ borderRadius: 14, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, boxShadow: chartColors.tooltipShadow, backdropFilter: 'blur(12px)' }}
                />
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke={chartColors.sage}
                  strokeWidth={2}
                  dot={{ fill: chartColors.sage, stroke: chartColors.surface, strokeWidth: 2, r: 4 }}
                  activeDot={{ r: 6, fill: chartColors.ember, stroke: chartColors.surface, strokeWidth: 2 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
    </div>
  )
}
