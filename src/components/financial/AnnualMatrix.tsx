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

  // Coluna fixa precisa de fundo sólido (senão os valores rolam por baixo
  // do vidro); --color-surface troca sozinho no escuro.
  const stickyBg = 'bg-[var(--color-surface)]'
  const thBase = 'px-3 py-2.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] border-b border-bone-200 whitespace-nowrap'

  return (
    <div className="card-luxury overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-xs border-separate border-spacing-0">
          <thead>
            <tr className="bg-bone-100">
              <th className={cn('sticky left-0 z-[1] text-left text-ink-400 min-w-[140px]', stickyBg, thBase)}>
                {t('annual.category')}
              </th>
              {Array.from({ length: 12 }, (_, m) => (
                <th
                  key={m}
                  className={cn(
                    'text-right',
                    thBase,
                    m === currentMonth ? 'text-sage-600 bg-sage-500/[0.08]' : 'text-ink-400',
                  )}
                >
                  {t(`annual.monthShort.${m}`)}
                </th>
              ))}
              <th className={cn('text-right text-ink-400', thBase)}>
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
                  <th className={cn('sticky left-0 z-[1] text-left px-3 py-2.5 font-normal text-ink-600 border-b border-bone-100', stickyBg)}>
                    {cat}
                  </th>
                  {budget.months.map(m => {
                    const cell = m.categories.find(c => c.category === cat)
                    const future = m.month > currentMonth
                    return (
                      <td
                        key={m.month}
                        className={cn(
                          'text-right px-3 py-2.5 border-b border-bone-100 whitespace-nowrap tabular-nums font-mono text-[11.5px]',
                          m.month === currentMonth && 'bg-sage-500/[0.06]',
                        )}
                        title={cell ? `${formatCurrency(cell.spent)} / ${formatCurrency(cell.budgeted)}` : undefined}
                      >
                        <span className={cellTone(cell?.spent || 0, cell?.budgeted || 0, future)}>
                          {future ? '—' : `${Math.round(((cell?.spent || 0) / Math.max(cell?.budgeted || 1, 1)) * 100)}%`}
                        </span>
                      </td>
                    )
                  })}
                  <td className="text-right px-3 py-2.5 border-b border-bone-100 whitespace-nowrap tabular-nums font-medium text-ink-700">
                    {formatCurrency(rowSpent)}
                    <span className="text-ink-300 font-normal"> / {formatCurrency(rowBudgeted)}</span>
                  </td>
                </tr>
              )
            })}
            {/* Totals row */}
            <tr className="bg-bone-100">
              <th className={cn('sticky left-0 z-[1] text-left px-3 py-2.5 font-mono text-[10.5px] uppercase tracking-[0.08em] font-medium text-ink-600 border-t border-bone-200', stickyBg)}>
                Total
              </th>
              {totals.map((t, m) => (
                <td key={m} className={cn('text-right px-3 py-2.5 border-t border-bone-200 whitespace-nowrap tabular-nums text-ink-500', m === currentMonth && 'bg-sage-500/[0.08]')}>
                  {m > currentMonth ? '—' : formatCurrency(t.spent)}
                </td>
              ))}
              <td className="text-right px-3 py-2.5 border-t border-bone-200 whitespace-nowrap tabular-nums font-medium text-ink-700">
                {formatCurrency(yearSpent)} <span className="text-ink-300 font-normal">/ {formatCurrency(yearBudget)}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mono-label px-4 py-2.5 border-t border-bone-100 !normal-case !tracking-[0.02em]">{t('annual.cellHint')}</p>
    </div>
  )
}
