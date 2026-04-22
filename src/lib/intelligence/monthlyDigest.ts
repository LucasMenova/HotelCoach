import type { CapexProject, Expense, MonthlyBudget, MonthlyDigest, MonthlyDigestHighlight } from '@/lib/types'
import { expensesInMonth, sumExpenses } from './projections'

/** Gera um resumo mensal com 3 destaques — maior economia, maior estouro, CAPEX concluído. */
export function generateMonthlyDigest(
  propertyId: string,
  year: number,
  month: number, // 0-indexed
  expenses: Expense[],
  budget: MonthlyBudget,
  capexProjects: CapexProject[],
): MonthlyDigest {
  const monthExpenses = expensesInMonth(expenses, year, month)
  const opex = sumExpenses(monthExpenses.filter(e => e.expenseType === 'opex'))
  const capex = sumExpenses(monthExpenses.filter(e => e.expenseType === 'capex'))
  const totalSpent = opex + capex
  const budgetTotal = budget.total

  // Destaques por categoria — maior economia e maior estouro
  const sortedBySaving = [...budget.categories].sort((a, b) => (b.budgeted - b.spent) - (a.budgeted - a.spent))
  const sortedByOverrun = [...budget.categories].sort((a, b) => (b.spent - b.budgeted) - (a.spent - a.budgeted))

  const highlights: MonthlyDigestHighlight[] = []
  const topSaving = sortedBySaving[0]
  if (topSaving && topSaving.budgeted - topSaving.spent > 0) {
    highlights.push({
      type: 'saving',
      title: topSaving.category,
      amount: topSaving.budgeted - topSaving.spent,
      context: `${Math.round(((topSaving.budgeted - topSaving.spent) / Math.max(topSaving.budgeted, 1)) * 100)}% do orçamento`,
    })
  }
  const topOverrun = sortedByOverrun[0]
  if (topOverrun && topOverrun.spent - topOverrun.budgeted > 0) {
    highlights.push({
      type: 'overrun',
      title: topOverrun.category,
      amount: topOverrun.spent - topOverrun.budgeted,
      context: `${Math.round(((topOverrun.spent - topOverrun.budgeted) / Math.max(topOverrun.budgeted, 1)) * 100)}% acima`,
    })
  }
  const milestone = capexProjects.find(p => {
    if (!p.completedAt) return false
    const d = new Date(p.completedAt)
    return d.getFullYear() === year && d.getMonth() === month
  })
  if (milestone) {
    highlights.push({
      type: 'capex_milestone',
      title: milestone.name,
      amount: milestone.totalBudget,
      context: milestone.businessCase.slice(0, 80) + (milestone.businessCase.length > 80 ? '...' : ''),
    })
  }

  const monthStr = `${year}-${String(month + 1).padStart(2, '0')}`
  return {
    id: `digest-${propertyId}-${monthStr}`,
    propertyId,
    month: monthStr,
    generatedAt: new Date(),
    totalSpent,
    budgetUsagePct: budgetTotal > 0 ? (totalSpent / budgetTotal) * 100 : 0,
    opex,
    capex,
    highlights,
  }
}
