'use client'

import { useState } from 'react'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LineChart, Line } from 'recharts'
import { formatCurrency } from '@/lib/utils'
import { TrendingDown, ArrowRight } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { useChartColors } from '@/lib/useChartColors'
import { CapexProjectCard } from '@/components/financial/CapexProjectCard'
import { CapexProjectDetail } from '@/components/financial/CapexProjectDetail'
import { IntelligenceTab } from '@/components/financial/IntelligenceTab'
import { AnnualTab } from '@/components/financial/AnnualTab'
import { Check } from 'lucide-react'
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

  return (
    <div className="page-enter">
      <Header title={t('financial.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8 space-y-6">
        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('ownerFinancial.title')}</h1>
          <p className="text-sm text-ink-400">Março 2026</p>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link href="/manager/financial" className="card-luxury p-5 block hover:shadow-luxury-md transition-shadow group">
            <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('financial.totalSpent')}</p>
            <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{formatCurrency(totalSpent)}</p>
            <div className="mt-2 pt-2 border-t border-bone-100 space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-ink-500">{t('financial.operation')}</span>
                <span className="text-ink-600 font-medium">{formatCurrency(opexSpent)}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-ink-500">{t('financial.investments')}</span>
                <span className="text-ink-600 font-medium">{formatCurrency(capexSpent)}</span>
              </div>
            </div>
            <div className="flex items-center justify-between mt-3">
              <div className="flex items-center gap-1.5">
                <TrendingDown size={14} strokeWidth={1.5} className="text-status-ready" />
                <span className="text-xs text-status-ready font-medium">{Math.abs(diff).toFixed(0)}% {t('ownerFinancial.belowLastMonth')}</span>
              </div>
              <ArrowRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-sage-500 transition-colors" />
            </div>
          </Link>
          <div className="card-luxury p-5">
            <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('financial.monthlyBudget')}</p>
            <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{formatCurrency(budget)}</p>
            <p className="text-xs text-ink-400 mt-2">{t('ownerFinancial.monthRef')}</p>
          </div>
          <div className="card-luxury p-5">
            <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('financial.availableBalance')}</p>
            <p className="font-display text-3xl text-sage-600">{formatCurrency(budget - totalSpent)}</p>
            <p className="text-xs text-ink-400 mt-2">{budget > 0 ? (((budget - totalSpent) / budget) * 100).toFixed(0) : 0}% {t('ownerFinancial.ofBudget')}</p>
          </div>
        </div>

        {/* Category Breakdown */}
        <div className="card-luxury p-6">
          <h2 className="font-display text-lg text-ink-600 mb-4">{t('financial.byCategory')}</h2>
          <div className="space-y-3">
            {(monthlyBudget?.categories || []).map(cat => {
              const pct = (cat.spent / cat.budgeted) * 100
              const over = pct > 100
              return (
                <div key={cat.category}>
                  <div className="flex items-center justify-between text-sm mb-1.5">
                    <span className="text-ink-500 font-medium">{cat.category}</span>
                    <div className="flex items-center gap-3">
                      <span className="text-ink-500">{formatCurrency(cat.spent)}</span>
                      <span className={`text-xs font-medium ${over ? 'text-status-alert' : pct > 80 ? 'text-status-attention' : 'text-sage-600'}`}>
                        {pct.toFixed(0)}%
                      </span>
                    </div>
                  </div>
                  <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-700 ${over ? 'bg-status-red' : pct > 80 ? 'bg-status-yellow' : 'bg-sage-400'}`}
                      style={{ width: `${Math.min(pct, 100)}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Annual summary card + approval */}
        {annualBudget && !showAnnualDetail && (
          <div className="card-luxury p-5">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium mb-1">
                  {t('annual.summaryOwner')} · {annualBudget.year}
                </p>
                <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">
                  {formatCurrency(annualBudget.months.reduce((s, m) => s + m.categories.reduce((a, c) => a + c.budgeted, 0), 0))}
                </p>
                <p className="text-xs text-ink-500 mt-1">
                  {t(`annual.status.${annualBudget.status}`)}
                </p>
                {annualBudget.status === 'pending_approval' && (
                  <p className="text-xs text-status-attention-text mt-1.5">{t('annual.pendingApprovalNote')}</p>
                )}
              </div>
              <div className="flex flex-col gap-2 items-stretch">
                {annualBudget.status === 'pending_approval' && (
                  <button
                    onClick={() => { updateAnnualBudget({ status: 'approved', approvedBy: 'thiago' }); toast.success(t('annual.approved')) }}
                    className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-sage-500 hover:bg-sage-600 text-white text-xs font-medium transition-colors"
                  >
                    <Check size={14} strokeWidth={1.5} /> {t('annual.approve')}
                  </button>
                )}
                <button
                  onClick={() => setShowAnnualDetail(true)}
                  className="px-4 py-2 rounded-lg border border-bone-200 text-ink-500 hover:bg-bone-50 text-xs font-medium transition-colors"
                >
                  {t('annual.viewAnnualTab')}
                </button>
              </div>
            </div>
          </div>
        )}
        {showAnnualDetail && annualBudget && (
          <div>
            <button onClick={() => setShowAnnualDetail(false)} className="text-xs text-sage-600 mb-2 hover:text-sage-700">
              ← {t('financial.title')}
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
                <div className="flex items-center justify-between mb-3">
                  <h2 className="font-display text-lg text-ink-600">{t('financial.investments')}</h2>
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
        <div className="card-luxury p-6">
          <h2 className="font-display text-lg text-ink-600 mb-4">{t('financial.trend')}</h2>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: chartColors.axisTick }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false} tickFormatter={v => `R$${(v/1000).toFixed(0)}k`} />
                <Tooltip formatter={(value: number) => formatCurrency(value)} labelStyle={{ color: chartColors.tooltipText, fontWeight: 500 }} contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, boxShadow: 'none' }} />
                <Line type="monotone" dataKey="value" stroke={chartColors.sage} strokeWidth={1.5} dot={{ fill: chartColors.sage, r: 4 }} activeDot={{ r: 6 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  )
}
