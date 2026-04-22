'use client'

import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { useTheme } from '@/contexts/ThemeContext'
import { useChartColors } from '@/lib/useChartColors'
import { formatCurrency, expenseCategoryKey } from '@/lib/utils'
import type { AnnualBudget } from '@/lib/types'

interface Props {
  budget: AnnualBudget
}

export function BudgetWaterfall({ budget }: Props) {
  const { t } = useTheme()
  const chartColors = useChartColors()

  // Agrega gasto do ano por categoria e adiciona provisões CAPEX como "Investimentos".
  const byCat = new Map<string, number>()
  budget.months.forEach(m => m.categories.forEach(c => {
    byCat.set(c.category, (byCat.get(c.category) || 0) + c.spent)
  }))
  const capexTotal = budget.capexProvisions.reduce((s, p) => s + p.amount, 0)

  const data = [
    ...Array.from(byCat, ([category, value]) => ({ name: t(expenseCategoryKey(category)), value, fill: chartColors.sage })).sort((a, b) => b.value - a.value),
    { name: t('annual.capexProvisions'), value: capexTotal, fill: chartColors.sage },
  ]

  return (
    <div className="card-luxury p-5">
      <h3 className="font-display text-base text-ink-600 mb-4">{t('annual.waterfallTitle')}</h3>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 10, left: 10, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} horizontal={false} />
            <XAxis type="number" tick={{ fontSize: 10, fill: chartColors.axisTick }} axisLine={false} tickLine={false} tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
            <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: chartColors.axisTick }} axisLine={false} tickLine={false} width={90} />
            <Tooltip
              formatter={(v: number) => formatCurrency(v)}
              contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }}
            />
            <Bar dataKey="value" radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
