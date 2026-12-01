'use client'

import { ArrowLeft, Calendar, Wrench, TrendingDown } from 'lucide-react'
import { cn, formatCurrency, expenseCategoryKey } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { useTheme } from '@/contexts/ThemeContext'
import type { CapexProject, CapexStatus, Expense } from '@/lib/types'
import { CountUp } from '@/components/fx/Motion'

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
    <div className="animate-slide-up">
      <button
        type="button"
        onClick={onBack}
        className="group cc-btn-ghost !px-3 !py-1.5 mb-4 -ml-1"
      >
        <ArrowLeft size={16} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" /> {t('capex.backToList')}
      </button>

      {/* Header card */}
      <div className="card-luxury p-6 mb-5">
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <span className={cn('text-[11px] font-medium px-2.5 py-0.5 rounded-full border', style.bg, style.text)}>
            {t(`capex.status.${project.status}`)}
          </span>
          <span className="cc-badge-passive">
            {t('financial.capex')}
          </span>
          {project.paybackMonths && (
            <span className="mono-label flex items-center gap-1">
              <TrendingDown size={11} strokeWidth={1.5} /> {t('capex.payback')}: {project.paybackMonths} {t('capex.paybackMonths')}
            </span>
          )}
        </div>
        <h1 className="font-display text-[30px] md:text-[36px] leading-[1.05] tracking-[-0.025em] text-ink-700 mb-2">{project.name}</h1>
        <p className="text-sm text-ink-500 leading-relaxed max-w-2xl">{project.description}</p>

        {/* Budget bar */}
        <div className="mt-5 pt-5 border-t border-bone-200">
          <div className="flex items-end justify-between gap-4 mb-3">
            <div>
              <p className="mono-label">{t('capex.execution')}</p>
              <p className="font-display text-[26px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
                <CountUp value={spent} format={formatCurrency} />{' '}
                <span className="text-sm text-ink-400 font-sans">/ {formatCurrency(project.totalBudget)}</span>
              </p>
            </div>
            <div className="text-right">
              <p className="mono-label">
                {over ? t('capex.exceeded') : t('capex.remaining')}
              </p>
              <p className={cn('font-display text-[26px] leading-none tracking-[-0.02em] mt-2 tabular-nums', over ? 'text-status-alert' : 'text-sage-600')}>
                <CountUp value={Math.abs(remaining)} format={formatCurrency} />
              </p>
            </div>
          </div>
          <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
            <div
              className={cn('h-full rounded-full transition-[width] duration-mh-slow ease-mh', over ? 'bg-mh-alert-critical' : pct >= 80 ? 'bg-clay-400' : 'bg-sage-500')}
              style={{ width: `${Math.min(pct, 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Business case */}
      <div className="card-luxury p-6 mb-5">
        <p className="kicker mb-3">
          {t('capex.businessCase')}
        </p>
        <p className="text-sm text-ink-600 leading-relaxed whitespace-pre-wrap">{project.businessCase}</p>
      </div>

      {/* Timeline */}
      <div className="card-luxury p-6 mb-5">
        <div className="flex items-center gap-2 mb-4">
          <Calendar size={14} strokeWidth={1.5} className="text-ink-400" />
          <p className="kicker">{t('capex.timeline')}</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <p className="mono-label">{t('capex.startDate')}</p>
            <p className="text-sm text-ink-700 font-medium mt-1">{formatDate(project.startDate)}</p>
          </div>
          <div>
            <p className="mono-label">{t('capex.expectedEnd')}</p>
            <p className="text-sm text-ink-700 font-medium mt-1">{formatDate(project.expectedEndDate)}</p>
          </div>
          {project.completedAt && (
            <div>
              <p className="mono-label">{t('capex.completedAt')}</p>
              <p className="text-sm text-sage-600 font-medium mt-1">{formatDate(project.completedAt)}</p>
            </div>
          )}
        </div>
      </div>

      {/* Photos */}
      <div className="card-luxury p-6 mb-5">
        <p className="kicker mb-4">{t('capex.photos')}</p>
        {project.photoUrls.length > 0 ? (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {project.photoUrls.map((url, i) => (
              <div key={i} className="group aspect-square rounded-[16px] overflow-hidden bg-bone-100 border border-bone-200">
                <img
                  src={url}
                  alt={`${project.name} ${i + 1}`}
                  className="w-full h-full object-cover transition-transform duration-mh-slow ease-mh group-hover:scale-[1.04]"
                />
              </div>
            ))}
          </div>
        ) : (
          <p className="mono-label">{t('capex.noPhotos')}</p>
        )}
      </div>

      {/* Linked expenses */}
      <div className="card-luxury p-6">
        <div className="flex items-center gap-2 mb-3">
          <Wrench size={14} strokeWidth={1.5} className="text-ink-400" />
          <p className="kicker">
            {t('capex.linkedExpenses')} <span className="tabular-nums">({linked.length})</span>
          </p>
        </div>
        {linked.length > 0 ? (
          <div className="divide-y divide-bone-200">
            {linked.map(exp => (
              <div key={exp.id} className="py-3 flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-ink-700">{exp.description}</p>
                  <p className="text-xs text-ink-400 mt-0.5">
                    {t(expenseCategoryKey(exp.category))}{exp.supplierName ? ` · ${exp.supplierName}` : ''}
                  </p>
                </div>
                <div className="text-right flex-shrink-0">
                  <p className="text-sm font-medium text-ink-700 tabular-nums">{formatCurrency(exp.amount)}</p>
                  <p className="font-mono text-[10.5px] text-ink-400 mt-0.5">{formatDate(exp.date)}</p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="mono-label">—</p>
        )}
      </div>

      {readOnly && (
        <p className="mono-label text-center mt-5 !normal-case !tracking-[0.02em]">{t('capex.ownerNote')}</p>
      )}
    </div>
  )
}
