import type { Expense, MonthlyBudget, OccupancyLog } from '@/lib/types'

export function sumExpenses(expenses: Expense[]): number {
  return expenses.reduce((s, e) => s + e.amount, 0)
}

export function expensesInMonth(expenses: Expense[], year: number, month: number): Expense[] {
  return expenses.filter(e => {
    const d = new Date(e.date)
    return d.getFullYear() === year && d.getMonth() === month
  })
}

/** Extrapolação linear: se hoje é dia N de um mês com D dias e já gastamos X,
 *  projeção de fechamento = X * (D / N). Retorna null quando o dia é muito
 *  cedo para ter confiança (default: antes do dia 10). */
export function projectMonthClose(spent: number, today: Date, minDay = 10): number | null {
  const day = today.getDate()
  if (day < minDay) return null
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()
  return (spent / day) * daysInMonth
}

export interface CostPerDayBreakdown {
  occupiedDays: number
  emptyDays: number
  totalDays: number
  totalSpent: number
  guestRelatedSpent: number
  variableSpent: number
  fixedSpent: number
  costPerOccupiedDay: number
  costPerEmptyDay: number
  costPerGuestDay: number | null
}

/** Heurística simples de fixo/variável:
 *  - Despesas com category 'Manutenção', 'Veículos', 'Limpeza' e 'Lavanderia'
 *    tendem a ser recorrência (fixo).
 *  - Demais categorias são tratadas como variável (puxa mais quando ocupa).
 *  - `isGuestRelated: true` força classificação como variável.
 */
const FIXED_CATEGORIES = new Set(['Manutenção', 'Veículos', 'Limpeza', 'Lavanderia'])

export function costPerDay(
  expenses: Expense[],
  occupancy: OccupancyLog[],
  monthRef: Date = new Date(),
): CostPerDayBreakdown {
  const year = monthRef.getFullYear()
  const month = monthRef.getMonth()

  const monthExpenses = expensesInMonth(expenses, year, month)
  const monthOccupancy = occupancy.filter(o => {
    const d = new Date(o.date)
    return d.getFullYear() === year && d.getMonth() === month
  })

  const occupiedDays = monthOccupancy.filter(o => o.status === 'occupied').length
  const totalDays = new Date(year, month + 1, 0).getDate()
  const emptyDays = Math.max(totalDays - occupiedDays, 0)
  const totalSpent = sumExpenses(monthExpenses)

  const guestRelatedSpent = sumExpenses(monthExpenses.filter(e => e.isGuestRelated))
  const fixedSpent = sumExpenses(monthExpenses.filter(e => FIXED_CATEGORIES.has(e.category) && !e.isGuestRelated))
  const variableSpent = totalSpent - fixedSpent

  const costPerOccupiedDay = occupiedDays > 0
    ? (fixedSpent / totalDays) + (variableSpent / Math.max(occupiedDays, 1))
    : 0
  const costPerEmptyDay = totalDays > 0 ? fixedSpent / totalDays : 0

  const totalGuestDays = monthOccupancy.reduce((s, o) => s + (o.status === 'occupied' ? (o.guestCount || 0) : 0), 0)
  const costPerGuestDay = totalGuestDays > 0 && guestRelatedSpent > 0
    ? guestRelatedSpent / totalGuestDays
    : null

  return {
    occupiedDays,
    emptyDays,
    totalDays,
    totalSpent,
    guestRelatedSpent,
    variableSpent,
    fixedSpent,
    costPerOccupiedDay,
    costPerEmptyDay,
    costPerGuestDay,
  }
}

export interface YoYCompare {
  current: number
  previous: number | null
  pctChange: number | null
}

export function yoyCompare(
  monthlyTrend: { month: string; value: number }[],
  currentIdx: number,
): YoYCompare {
  const current = monthlyTrend[currentIdx]?.value ?? 0
  const prev = monthlyTrend[currentIdx - 12]
  if (!prev) return { current, previous: null, pctChange: null }
  return {
    current,
    previous: prev.value,
    pctChange: prev.value > 0 ? ((current - prev.value) / prev.value) * 100 : null,
  }
}
