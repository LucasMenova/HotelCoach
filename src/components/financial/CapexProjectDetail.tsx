'use client'

import { ArrowLeft, Calendar, Wrench, TrendingDown } from 'lucide-react'
import { cn, formatCurrency, expenseCategoryKey } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { useTheme } from '@/contexts/ThemeContext'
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
  onBack: () => void
  readOnly?: boolean
}

export function CapexProjectDetail({ project, expenses, onBack, readOnly }: Props) {
  const { t } = useTheme()
  const { formatDate } = useLocalizedFormatters()
  const linked = expenses.filter(e => e.capexProjectId === project.id)
  const spent = linked.reduce((s, e) => s + e.amount, 0)
  const remaining = project.totalBudget - spent
  const pct = project.totalBudget > 0 ? (spent / project.totalBudget) * 100 : 0
  const over = spent > project.totalBudget
  const style = statusStyle[project.status]

  return (
    <div>
      <button
        onClick={onBack}
        className="flex items-center gap-2 text-sm text-ink-400 hover:text-ink-500 mb-4"
      >
        <ArrowLeft size={16} strokeWidth={1.5} /> {t('capex.backToList')}
      </button>

      {/* Header card */}
      <div className="card-luxury p-5 mb-5">
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <span className={cn('text-xs font-medium px-2 py-0.5 rounded-full border', style.bg, style.text)}>
            {t(`capex.status.${project.status}`)}
          </span>
          <span className="text-xs font-medium text-sage-700 bg-sage-50 border border-sage-200 px-2 py-0.5 rounded-full">
            {t('financial.capex')}
          </span>
          {project.paybackMonths && (
            <span className="text-[10px] text-ink-400 flex items-center gap-1">
              <TrendingDown size={11} strokeWidth={1.5} /> {t('capex.payback')}: {project.paybackMonths} {t('capex.paybackMonths')}
            </span>
          )}
        </div>
        <h1 className="font-display text-2xl text-ink-700 mb-2">{project.name}</h1>
        <p className="text-sm text-ink-500 leading-relaxed">{project.description}</p>

        {/* Budget bar */}
        <div className="mt-4 pt-4 border-t border-bone-100">
          <div className="flex items-center justify-between mb-2">
            <div>
              <p className="text-[10px] uppercase tracking-wide text-ink-400">{t('capex.execution')}</p>
              <p className="font-display text-xl text-ink-700">
                {formatCurrency(spent)} <span className="text-sm text-ink-400 font-sans">/ {formatCurrency(project.totalBudget)}</span>
              </p>
            </div>
            <div className="text-right">
              <p className="text-[10px] uppercase tracking-wide text-ink-400">
                {over ? t('capex.exceeded') : t('capex.remaining')}
              </p>
              <p className={cn('font-display text-xl', over ? 'text-status-alert' : 'text-sage-600')}>
                {formatCurrency(Math.abs(remaining))}
              </p>
            </div>
          </div>
          <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
            <div
              className={cn('h-full rounded-full', over ? 'bg-status-red' : pct >= 80 ? 'bg-status-yellow' : 'bg-sage-400')}
              style={{ width: `${Math.min(pct, 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Business case */}
      <div className="card-luxury p-5 mb-5">
        <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium mb-2">
          {t('capex.businessCase')}
        </p>
        <p className="text-sm text-ink-500 leading-relaxed whitespace-pre-wrap">{project.businessCase}</p>
      </div>

      {/* Timeline */}
      <div className="card-luxury p-5 mb-5">
        <div className="flex items-center gap-2 mb-3">
          <Calendar size={14} strokeWidth={1.5} className="text-ink-400" />
          <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium">{t('capex.timeline')}</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <p className="text-ink-400">{t('capex.startDate')}</p>
            <p className="text-sm text-ink-600 font-medium mt-0.5">{formatDate(project.startDate)}</p>
          </div>
          <div>
            <p className="text-ink-400">{t('capex.expectedEnd')}</p>
            <p className="text-sm text-ink-600 font-medium mt-0.5">{formatDate(project.expectedEndDate)}</p>
          </div>
          {project.completedAt && (
            <div>
              <p className="text-ink-400">{t('capex.completedAt')}</p>
              <p className="text-sm text-sage-700 font-medium mt-0.5">{formatDate(project.completedAt)}</p>
            </div>
          )}
        </div>
      </div>

      {/* Photos */}
      <div className="card-luxury p-5 mb-5">
        <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium mb-3">{t('capex.photos')}</p>
        {project.photoUrls.length > 0 ? (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {project.photoUrls.map((url, i) => (
              <div key={i} className="aspect-square rounded-lg overflow-hidden bg-bone-50">
                <img src={url} alt={`${project.name} ${i + 1}`} className="w-full h-full object-cover" />
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-ink-400 italic">{t('capex.noPhotos')}</p>
        )}
      </div>

      {/* Linked expenses */}
      <div className="card-luxury p-5">
        <div className="flex items-center gap-2 mb-3">
          <Wrench size={14} strokeWidth={1.5} className="text-ink-400" />
          <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium">
            {t('capex.linkedExpenses')} ({linked.length})
          </p>
        </div>
        {linked.length > 0 ? (
          <div className="divide-y divide-bone-100">
            {linked.map(exp => (
              <div key={exp.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-ink-600">{exp.description}</p>
                  <p className="text-xs text-ink-400 mt-0.5">
                    {t(expenseCategoryKey(exp.category))}{exp.supplierName ? ` · ${exp.supplierName}` : ''}
                  </p>
                </div>
                <div className="text-right flex-shrink-0">
                  <p className="text-sm font-medium text-ink-700">{formatCurrency(exp.amount)}</p>
                  <p className="text-[10px] text-ink-400">{formatDate(exp.date)}</p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-ink-400 italic">—</p>
        )}
      </div>

      {readOnly && (
        <p className="text-xs text-ink-400 italic text-center mt-5">{t('capex.ownerNote')}</p>
      )}
    </div>
  )
}
