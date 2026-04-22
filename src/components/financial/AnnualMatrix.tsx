'use client'

import { cn, formatCurrency } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import type { AnnualBudget } from '@/lib/types'

interface Props {
  budget: AnnualBudget
}

export function AnnualMatrix({ budget }: Props) {
  const { t } = useTheme()
  const categories = budget.months[0]?.categories.map(c => c.category) || []
  const currentMonth = new Date().getMonth()

  const totals = Array.from({ length: 12 }, (_, m) => {
    const row = budget.months[m]
    const budgeted = row.categories.reduce((s, c) => s + c.budgeted, 0)
    const spent = row.categories.reduce((s, c) => s + c.spent, 0)
    return { budgeted, spent }
  })

  const yearBudget = totals.reduce((s, t) => s + t.budgeted, 0)
  const yearSpent = totals.reduce((s, t) => s + t.spent, 0)

  const cellTone = (spent: number, budgeted: number, future: boolean) => {
    if (future || budgeted === 0) return 'text-ink-300'
    const pct = (spent / budgeted) * 100
    if (pct > 100) return 'text-status-alert font-medium'
    if (pct >= 80) return 'text-status-attention'
    return 'text-ink-500'
  }

  return (
    <div className="card-luxury overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-xs border-separate border-spacing-0">
          <thead>
            <tr className="bg-bone-50">
              <th className="sticky left-0 bg-bone-50 text-left px-3 py-2 font-medium text-ink-500 border-b border-bone-200 min-w-[140px]">
                {t('annual.category')}
              </th>
              {Array.from({ length: 12 }, (_, m) => (
                <th
                  key={m}
                  className={cn(
                    'text-right px-3 py-2 font-medium border-b border-bone-200 whitespace-nowrap',
                    m === currentMonth ? 'text-sage-700 bg-sage-50/50' : 'text-ink-500',
                  )}
                >
                  {t(`annual.monthShort.${m}`)}
                </th>
              ))}
              <th className="text-right px-3 py-2 font-medium text-ink-500 border-b border-bone-200 whitespace-nowrap">
                {t('annual.totalYear')}
              </th>
            </tr>
          </thead>
          <tbody>
            {categories.map(cat => {
              const rowSpent = budget.months.reduce((s, m) => {
                const c = m.categories.find(x => x.category === cat)
                return s + (c?.spent || 0)
              }, 0)
              const rowBudgeted = budget.months.reduce((s, m) => {
                const c = m.categories.find(x => x.category === cat)
                return s + (c?.budgeted || 0)
              }, 0)
              return (
                <tr key={cat}>
                  <th className="sticky left-0 bg-white text-left px-3 py-2 font-normal text-ink-500 border-b border-bone-100">
                    {cat}
                  </th>
                  {budget.months.map(m => {
                    const cell = m.categories.find(c => c.category === cat)
                    const future = m.month > currentMonth
                    return (
                      <td
                        key={m.month}
                        className={cn(
                          'text-right px-3 py-2 border-b border-bone-100 whitespace-nowrap tabular-nums',
                          m.month === currentMonth && 'bg-sage-50/30',
                        )}
                        title={cell ? `${formatCurrency(cell.spent)} / ${formatCurrency(cell.budgeted)}` : undefined}
                      >
                        <span className={cellTone(cell?.spent || 0, cell?.budgeted || 0, future)}>
                          {future ? '—' : `${Math.round(((cell?.spent || 0) / Math.max(cell?.budgeted || 1, 1)) * 100)}%`}
                        </span>
                      </td>
                    )
                  })}
                  <td className="text-right px-3 py-2 border-b border-bone-100 whitespace-nowrap tabular-nums font-medium text-ink-600">
                    {formatCurrency(rowSpent)}
                    <span className="text-ink-300"> / {formatCurrency(rowBudgeted)}</span>
                  </td>
                </tr>
              )
            })}
            {/* Totals row */}
            <tr className="bg-bone-50">
              <th className="sticky left-0 bg-bone-50 text-left px-3 py-2 font-medium text-ink-600 border-t border-bone-200">
                Total
              </th>
              {totals.map((t, m) => (
                <td key={m} className={cn('text-right px-3 py-2 border-t border-bone-200 whitespace-nowrap tabular-nums text-ink-500')}>
                  {m > currentMonth ? '—' : formatCurrency(t.spent)}
                </td>
              ))}
              <td className="text-right px-3 py-2 border-t border-bone-200 whitespace-nowrap tabular-nums font-medium text-ink-700">
                {formatCurrency(yearSpent)} <span className="text-ink-300">/ {formatCurrency(yearBudget)}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-[10px] text-ink-400 italic px-3 py-2 border-t border-bone-100">{t('annual.cellHint')}</p>
    </div>
  )
}
