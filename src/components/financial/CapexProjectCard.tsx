'use client'

import { cn, formatCurrency } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { Wrench } from 'lucide-react'
import type { CapexProject, CapexStatus, Expense } from '@/lib/types'

const statusStyle: Record<CapexStatus, { bg: string; text: string }> = {
  proposed: { bg: 'bg-status-attention-soft border-status-attention-border', text: 'text-status-attention-text' },
  approved: { bg: 'bg-status-progress-soft border-status-progress-border', text: 'text-status-progress-text' },
  in_progress: { bg: 'bg-sage-50 border-sage-200', text: 'text-sage-700' },
  completed: { bg: 'bg-status-ready-soft border-status-ready-border', text: 'text-status-ready-text' },
  cancelled: { bg: 'bg-status-alert-soft border-status-alert-border', text: 'text-status-alert-text' },
}

interface Props {
  project: CapexProject
  expenses: Expense[]
  onClick: () => void
}

export function CapexProjectCard({ project, expenses, onClick }: Props) {
  const { t } = useTheme()
  const linked = expenses.filter(e => e.capexProjectId === project.id)
  const spent = linked.reduce((s, e) => s + e.amount, 0)
  const pct = project.totalBudget > 0 ? Math.min((spent / project.totalBudget) * 100, 100) : 0
  const over = spent > project.totalBudget
  const cover = project.photoUrls[0]
  const style = statusStyle[project.status]

  return (
    <button
      onClick={onClick}
      className="card-luxury w-full text-left overflow-hidden hover:shadow-luxury-md transition-shadow flex flex-col md:flex-row gap-0"
    >
      {cover ? (
        <div className="md:w-32 h-32 md:h-auto bg-bone-50 flex-shrink-0">
          <img src={cover} alt={project.name} className="w-full h-full object-cover" />
        </div>
      ) : (
        <div className="md:w-32 h-24 md:h-auto bg-bone-50 flex-shrink-0 flex items-center justify-center">
          <Wrench size={22} strokeWidth={1.5} className="text-ink-300" />
        </div>
      )}
      <div className="flex-1 p-4 min-w-0">
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full border', style.bg, style.text)}>
            {t(`capex.status.${project.status}`)}
          </span>
          {project.paybackMonths && (
            <span className="text-[10px] text-ink-400">
              {t('capex.payback')}: {project.paybackMonths} {t('capex.paybackMonths')}
            </span>
          )}
        </div>
        <h3 className="font-medium text-sm text-ink-600 mb-1">{project.name}</h3>
        <p className="text-xs text-ink-400 line-clamp-2 mb-3">{project.description}</p>

        <div className="flex items-center justify-between text-xs mb-1.5">
          <span className="text-ink-500">
            {formatCurrency(spent)} <span className="text-ink-300">/ {formatCurrency(project.totalBudget)}</span>
          </span>
          <span className={cn('font-medium', over ? 'text-status-alert' : pct >= 80 ? 'text-status-attention' : 'text-sage-600')}>
            {Math.round(pct)}%
          </span>
        </div>
        <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden">
          <div
            className={cn(
              'h-full rounded-full transition-all',
              over ? 'bg-status-red' : pct >= 80 ? 'bg-status-yellow' : 'bg-sage-400',
            )}
            style={{ width: `${Math.min(pct, 100)}%` }}
          />
        </div>
      </div>
    </button>
  )
}
