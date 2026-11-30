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
      type="button"
      onClick={onClick}
      className="group card-luxury w-full text-left overflow-hidden flex flex-col md:flex-row gap-0 hover:border-sage-300/60"
    >
      {cover ? (
        <div className="relative md:w-36 h-36 md:h-auto bg-bone-100 flex-shrink-0 overflow-hidden">
          <img
            src={cover}
            alt={project.name}
            className="w-full h-full object-cover transition-transform duration-mh-slow ease-mh group-hover:scale-[1.04]"
          />
        </div>
      ) : (
        <div className="md:w-36 h-24 md:h-auto bg-bone-100 flex-shrink-0 flex items-center justify-center">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-bone-200 text-ink-300">
            <Wrench size={20} strokeWidth={1.5} />
          </span>
        </div>
      )}
      <div className="flex-1 p-5 min-w-0">
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <span className={cn('text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border', style.bg, style.text)}>
            {t(`capex.status.${project.status}`)}
          </span>
          {project.paybackMonths && (
            <span className="mono-label">
              {t('capex.payback')}: {project.paybackMonths} {t('capex.paybackMonths')}
            </span>
          )}
        </div>
        <h3 className="font-display text-[18px] leading-snug tracking-[-0.01em] text-ink-700 mb-1">{project.name}</h3>
        <p className="text-xs text-ink-400 line-clamp-2 mb-4 leading-relaxed">{project.description}</p>

        <div className="flex items-center justify-between text-xs mb-1.5">
          <span className="text-ink-600 tabular-nums">
            {formatCurrency(spent)} <span className="text-ink-300">/ {formatCurrency(project.totalBudget)}</span>
          </span>
          <span className={cn('font-mono text-[11px] font-medium tabular-nums', over ? 'text-status-alert' : pct >= 80 ? 'text-status-attention' : 'text-sage-600')}>
            {Math.round(pct)}%
          </span>
        </div>
        <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden">
          <div
            className={cn(
              'h-full rounded-full transition-[width] duration-mh-slow ease-mh',
              over ? 'bg-mh-alert-critical' : pct >= 80 ? 'bg-clay-400' : 'bg-sage-500',
            )}
            style={{ width: `${Math.min(pct, 100)}%` }}
          />
        </div>
      </div>
    </button>
  )
}
