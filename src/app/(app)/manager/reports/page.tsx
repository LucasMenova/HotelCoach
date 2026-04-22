'use client'

import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { formatCurrency } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { useChartColors } from '@/lib/useChartColors'
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { TrendingDown, CheckCircle2, Wrench, Package } from 'lucide-react'

export default function ReportsPage() {
  const { t } = useTheme()
  const { tickets: maintenanceTickets, checklists: checklistExecutions, monthlyBudgetData, monthlyTrendData } = useData()
  const monthlyBudget = monthlyBudgetData
  const monthlyTrend = monthlyTrendData
  const chartColors = useChartColors()
  const completionRate = checklistExecutions.length > 0 ? Math.round((checklistExecutions.filter(c => c.status === 'completed').length / checklistExecutions.length) * 100) : 0
  const resolvedTickets = maintenanceTickets.filter(t => t.status === 'resolved').length

  return (
    <div className="page-enter">
      <Header title={t('reports.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('reports.title')}</h1>
          <p className="text-sm text-ink-400">{t('reports.subtitle')} — Março 2026</p>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { icon: <CheckCircle2 size={18} strokeWidth={1.5} className="text-sage-500" />, value: `${completionRate}%`, label: t('reports.completionRate'), sub: t('reports.checklistsLabel') },
            { icon: <Wrench size={18} strokeWidth={1.5} className="text-clay-300" />, value: resolvedTickets, label: t('reports.resolvedTickets'), sub: t('reports.thisMonth') },
            { icon: <TrendingDown size={18} strokeWidth={1.5} className="text-status-ready" />, value: '23%', label: t('reports.savings'), sub: 'R$11k' },
            { icon: <Package size={18} strokeWidth={1.5} className="text-ink-400" />, value: '5', label: t('reports.stockAlerts'), sub: t('reports.pending') },
          ].map((stat, i) => (
            <div key={i} className="card-luxury p-4">
              <div className="mb-2">{stat.icon}</div>
              <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{stat.value}</p>
              <p className="text-xs font-medium text-ink-500 mt-0.5">{stat.label}</p>
              <p className="text-xs text-ink-300">{stat.sub}</p>
            </div>
          ))}
        </div>

        {/* Financial Trend */}
        <div className="card-luxury p-6">
          <h2 className="font-display text-lg text-ink-600 mb-4">{t('reports.financialTrend')}</h2>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: chartColors.axisTick }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: chartColors.axisTick }} axisLine={false} tickLine={false} tickFormatter={v => `R$${(v/1000).toFixed(0)}k`} />
                <Tooltip formatter={(v: number) => formatCurrency(v)} contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }} />
                <Line type="monotone" dataKey="value" stroke={chartColors.sage} strokeWidth={1.5} dot={{ fill: chartColors.sage, r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Budget Performance */}
        <div className="card-luxury p-6">
          <h2 className="font-display text-lg text-ink-600 mb-4">{t('reports.categoryPerformance')}</h2>
          <div className="space-y-3">
            {(monthlyBudget?.categories || []).map(cat => {
              const pct = (cat.spent / cat.budgeted) * 100
              const savings = cat.budgeted - cat.spent
              return (
                <div key={cat.category} className="flex items-center gap-4">
                  <p className="w-32 text-sm text-ink-500 truncate flex-shrink-0">{cat.category}</p>
                  <div className="flex-1 h-2 bg-bone-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${pct > 100 ? 'bg-status-red' : pct > 80 ? 'bg-status-yellow' : 'bg-sage-400'}`}
                      style={{ width: `${Math.min(pct, 100)}%` }}
                    />
                  </div>
                  <span className="text-xs text-ink-500 w-12 text-right flex-shrink-0">{pct.toFixed(0)}%</span>
                  <span className={`text-xs font-medium w-20 text-right flex-shrink-0 ${savings >= 0 ? 'text-sage-600' : 'text-status-alert'}`}>
                    {savings >= 0 ? `+${formatCurrency(savings)}` : formatCurrency(savings)}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
