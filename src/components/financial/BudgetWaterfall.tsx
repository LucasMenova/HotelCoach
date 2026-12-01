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
    ...Array.from(byCat, ([category, value]) => ({ name: t(expenseCategoryKey(category)), value, fill: chartColors.verdigris })).sort((a, b) => b.value - a.value),
    // Investimentos em ember: separa visualmente provisão CAPEX de gasto OPEX
    { name: t('annual.capexProvisions'), value: capexTotal, fill: chartColors.ember },
  ]

  return (
    <div className="card-luxury p-6">
      <div className="mb-4 flex items-end justify-between gap-3 flex-wrap">
        <div>
          <p className="kicker mb-1">{t('annual.spent')}</p>
          <h3 className="font-display text-[22px] leading-tight tracking-[-0.02em] text-ink-700">{t('annual.waterfallTitle')}</h3>
        </div>
        <div className="flex items-center gap-4 text-[11px] text-ink-400">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: chartColors.verdigris }} />
            OPEX
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: chartColors.ember }} />
            CAPEX
          </span>
        </div>
      </div>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 10, left: 10, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} horizontal={false} />
            <XAxis type="number" tick={{ fontSize: 10, fill: chartColors.axisTick }} axisLine={false} tickLine={false} tickFormatter={v => `${(v / 1000).toFixed(0)}k`} />
            <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: chartColors.axisTick }} axisLine={false} tickLine={false} width={90} />
            <Tooltip
              cursor={{ fill: chartColors.cursor }}
              formatter={(v: number) => formatCurrency(v)}
              labelStyle={{ color: chartColors.tooltipText, fontWeight: 500 }}
              itemStyle={{ color: chartColors.tooltipText }}
              contentStyle={{ borderRadius: 14, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, boxShadow: chartColors.tooltipShadow, fontSize: 12, backdropFilter: 'blur(12px)' }}
            />
            <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={18} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
