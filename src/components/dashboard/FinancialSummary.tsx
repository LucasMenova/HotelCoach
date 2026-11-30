'use client'

import { TrendingDown, TrendingUp, ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { formatCurrency, getBcpLocaleNow } from '@/lib/utils'
import { useData } from '@/contexts/DataContext'
import { CountUp } from '@/components/fx/Motion'

interface FinancialSummaryProps {
  role?: 'owner' | 'manager'
}

export function FinancialSummary({ role = 'owner' }: FinancialSummaryProps) {
  const { monthlyBudgetData, monthlyTrendData } = useData()
  const monthlyBudget = monthlyBudgetData
  const monthlyTrend = monthlyTrendData

  const currentMonth = monthlyBudget?.totalSpent || 0
  const lastMonth = monthlyTrend.length >= 2 ? monthlyTrend[monthlyTrend.length - 2].value : currentMonth
  const diff = lastMonth > 0 ? ((currentMonth - lastMonth) / lastMonth * 100) : 0
  const isDown = diff < 0

  const budgetUsed = (monthlyBudget?.total || 0) > 0 ? (currentMonth / (monthlyBudget?.total || 1)) * 100 : 0

  const href = role === 'owner' ? '/owner/financial' : '/manager/financial'
  const monthName = new Date().toLocaleDateString(getBcpLocaleNow(), { month: 'long' })

  return (
    <Link href={href} className="group card-luxury p-5 block">
      <div className="flex items-start justify-between gap-3 mb-5">
        <div className="min-w-0">
          <p className="kicker mb-2">Financeiro · {monthName}</p>
          <p className="font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
            <CountUp value={currentMonth} format={formatCurrency} />
          </p>
        </div>
        <div
          className={`flex shrink-0 items-center gap-1 px-2.5 py-1 rounded-full border text-[12px] font-medium ${
            isDown
              ? 'bg-status-ready-soft text-status-ready-text border-status-ready-border'
              : 'bg-status-alert-soft text-status-alert-text border-status-alert-border'
          }`}
        >
          {isDown ? <TrendingDown size={13} strokeWidth={1.5} /> : <TrendingUp size={13} strokeWidth={1.5} />}
          {Math.abs(diff).toFixed(0)}%
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex justify-between text-xs text-ink-400">
          <span>Orçamento mensal</span>
          <span className="font-mono text-[11px]">{budgetUsed.toFixed(0)}% utilizado</span>
        </div>
        <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-[width] duration-mh-slow ease-mh ${
              budgetUsed > 90 ? 'bg-alert-soft' : budgetUsed > 75 ? 'bg-clay-400' : 'bg-sage-500'
            }`}
            style={{ width: `${Math.min(budgetUsed, 100)}%` }}
          />
        </div>
        <div className="flex justify-between text-xs">
          <span className="text-ink-400">{formatCurrency(currentMonth)} gastos</span>
          <span className="text-ink-500 font-medium">{formatCurrency(monthlyBudget?.total || 0)} orçamento</span>
        </div>
      </div>

      {role === 'owner' && (
        <div className="mt-4 pt-3 border-t border-bone-200 flex items-center justify-between">
          <p className="text-xs text-ink-400">
            {isDown ? `${Math.abs(diff).toFixed(0)}% abaixo do mês passado` : `${diff.toFixed(0)}% acima do mês passado`}
          </p>
          <ArrowRight
            size={14}
            strokeWidth={1.5}
            className="text-ink-300 transition duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-sage-600"
          />
        </div>
      )}
    </Link>
  )
}
