'use client'

import { TrendingDown, TrendingUp, ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { formatCurrency } from '@/lib/utils'
import { useData } from '@/contexts/DataContext'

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

  return (
    <Link href={href} className="card-luxury p-5 block hover:shadow-luxury-md transition-shadow">
      <div className="flex items-start justify-between mb-4">
        <div>
          <p className="text-xs text-ink-400 uppercase tracking-wide font-medium mb-1">Financeiro — Março</p>
          <p className="font-display text-3xl text-ink-700">{formatCurrency(currentMonth)}</p>
        </div>
        <div className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-sm font-medium ${isDown ? 'bg-status-ready-soft text-status-ready-text' : 'bg-status-alert-soft text-status-alert-text'}`}>
          {isDown ? <TrendingDown size={14} strokeWidth={1.5} /> : <TrendingUp size={14} strokeWidth={1.5} />}
          {Math.abs(diff).toFixed(0)}%
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex justify-between text-xs text-ink-400">
          <span>Orçamento mensal</span>
          <span>{budgetUsed.toFixed(0)}% utilizado</span>
        </div>
        <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-700 ${budgetUsed > 90 ? 'bg-status-red' : budgetUsed > 75 ? 'bg-status-yellow' : 'bg-sage-400'}`}
            style={{ width: `${Math.min(budgetUsed, 100)}%` }}
          />
        </div>
        <div className="flex justify-between text-xs">
          <span className="text-ink-400">{formatCurrency(currentMonth)} gastos</span>
          <span className="text-ink-500 font-medium">{formatCurrency(monthlyBudget?.total || 0)} orçamento</span>
        </div>
      </div>

      {role === 'owner' && (
        <div className="mt-3 pt-3 border-t border-bone-100 flex items-center justify-between">
          <p className="text-xs text-ink-400">
            {isDown ? `${Math.abs(diff).toFixed(0)}% abaixo do mês passado` : `${diff.toFixed(0)}% acima do mês passado`}
          </p>
          <ArrowRight size={14} strokeWidth={1.5} className="text-ink-300" />
        </div>
      )}
    </Link>
  )
}
