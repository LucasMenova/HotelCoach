import type { DeviationAlert, Expense, MonthlyBudget } from '@/lib/types'
import { expensesInMonth, sumExpenses } from './projections'

/** Regra 1 — Categoria orçamentária estourada antes do dia 25.
 *  Retorna 1 alerta por categoria que está com `spent/budgeted > 1` e ainda não fechou o mês.
 */
export function categoryOverrunAlerts(budget: MonthlyBudget, today: Date): DeviationAlert[] {
  const day = today.getDate()
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()
  if (day >= 25 && day >= daysInMonth - 2) return []
  return budget.categories
    .filter(c => c.budgeted > 0 && c.spent / c.budgeted > 1)
    .map(c => ({
      id: `overrun-${c.category}`,
      rule: 'category_overrun' as const,
      severity: 'warning' as const,
      title: c.category,
      detail: `Estouro de ${(((c.spent - c.budgeted) / c.budgeted) * 100).toFixed(0)}% antes do fim do mês`,
      amount: c.spent - c.budgeted,
      actionHref: '/manager/financial',
    }))
}

/** Regra 2 — Fornecedor cobrou >15% acima do próprio histórico (ticket médio).
 *  Compara a despesa mais recente de cada supplier/category com a média das despesas anteriores
 *  desse mesmo supplier/category. Ignora se houver menos de 3 pontos históricos.
 */
export function supplierOverchargeAlerts(expenses: Expense[], today: Date): DeviationAlert[] {
  const byKey = new Map<string, Expense[]>()
  for (const e of expenses) {
    if (!e.supplierId && !e.supplierName) continue
    const key = `${e.supplierId || e.supplierName}|${e.category}`
    if (!byKey.has(key)) byKey.set(key, [])
    byKey.get(key)!.push(e)
  }
  const alerts: DeviationAlert[] = []
  byKey.forEach((list, key) => {
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    if (list.length < 4) return
    const [latest, ...rest] = list
    const history = rest.slice(0, 6)
    const avg = history.reduce((s, e) => s + e.amount, 0) / history.length
    if (avg === 0) return
    const pct = ((latest.amount - avg) / avg) * 100
    if (pct > 15) {
      alerts.push({
        id: `overcharge-${key}`,
        rule: 'supplier_overcharge',
        severity: pct > 30 ? 'critical' : 'warning',
        title: latest.supplierName || 'Fornecedor',
        detail: `${pct.toFixed(0)}% acima do ticket médio (${latest.category})`,
        amount: latest.amount - avg,
      })
    }
  })
  return alerts
}

/** Regra 3 — consumo utilities (energia/água) >25% acima da média dos últimos 6 meses.
 *  Simples: soma despesas atuais de certas subcategorias/descrições e compara.
 *  Para o protótipo: filtra descrições que contêm "luz", "energia", "água".
 */
const UTILITY_PATTERNS = /\b(energia|luz|água|agua|saneamento|eletricidade)\b/i

export function utilitiesSpikeAlerts(expenses: Expense[], today: Date): DeviationAlert[] {
  const year = today.getFullYear()
  const month = today.getMonth()
  const current = expensesInMonth(expenses, year, month).filter(e => UTILITY_PATTERNS.test(e.description))
  const currentTotal = sumExpenses(current)
  if (currentTotal === 0) return []

  // média dos últimos 6 meses (excluindo o atual)
  const historical: number[] = []
  for (let i = 1; i <= 6; i++) {
    const d = new Date(year, month - i, 1)
    const ms = expensesInMonth(expenses, d.getFullYear(), d.getMonth()).filter(e => UTILITY_PATTERNS.test(e.description))
    historical.push(sumExpenses(ms))
  }
  const nonZero = historical.filter(v => v > 0)
  if (nonZero.length === 0) return []
  const avg = nonZero.reduce((s, v) => s + v, 0) / nonZero.length
  if (avg === 0) return []
  const pct = ((currentTotal - avg) / avg) * 100
  if (pct <= 25) return []
  return [{
    id: 'utilities-spike',
    rule: 'utilities_spike',
    severity: pct > 50 ? 'critical' : 'warning',
    title: 'Consumo de utilidades',
    detail: `${pct.toFixed(0)}% acima da média de 6 meses`,
    amount: currentTotal - avg,
    actionHref: '/manager/financial',
  }]
}

export function allDeviationAlerts(
  expenses: Expense[],
  budget: MonthlyBudget,
  today: Date = new Date(),
): DeviationAlert[] {
  return [
    ...categoryOverrunAlerts(budget, today),
    ...utilitiesSpikeAlerts(expenses, today),
    ...supplierOverchargeAlerts(expenses, today),
  ]
}
