'use client'

import { useState } from 'react'
import { FileSpreadsheet, FileText, Check, Loader2 } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { useProperty } from '@/contexts/PropertyContext'
import { cn, formatCurrency } from '@/lib/utils'
import { AnnualMatrix } from './AnnualMatrix'
import { BudgetWaterfall } from './BudgetWaterfall'
import toast from 'react-hot-toast'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp } from '@/components/fx/Motion'
import type { AnnualBudget, AnnualBudgetStatus } from '@/lib/types'

const statusStyle: Record<AnnualBudgetStatus, string> = {
  draft: 'bg-bone-100 text-ink-500 border-bone-200',
  pending_approval: 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  approved: 'bg-status-ready-soft text-status-ready-text border-status-ready-border',
}

export function AnnualTab({ canApprove = false }: { canApprove?: boolean }) {
  const { t, tt } = useTheme()
  const { annualBudget, capexProjects, expenseList, updateAnnualBudget } = useData()
  const { currentProperty } = useProperty()
  const [exporting, setExporting] = useState<'pdf' | 'excel' | null>(null)

  if (!annualBudget) {
    return (
      <div className="card-luxury">
        <EmptyState
          title={t('annual.title')}
          meta={tt('annual.empty', 'orçamento anual ainda não cadastrado')}
          className="py-12"
        />
      </div>
    )
  }

  const yearBudget = annualBudget.months.reduce((s, m) => s + m.categories.reduce((a, c) => a + c.budgeted, 0), 0)
  const yearSpent = annualBudget.months.reduce((s, m) => s + m.categories.reduce((a, c) => a + c.spent, 0), 0)
  const capexTotal = annualBudget.capexProvisions.reduce((s, p) => s + p.amount, 0)

  const handleExport = async (kind: 'pdf' | 'excel') => {
    setExporting(kind)
    try {
      if (kind === 'pdf') {
        const { exportAnnualPdf } = await import('@/lib/export/financialPdf')
        await exportAnnualPdf(annualBudget, expenseList, capexProjects, currentProperty.name)
        toast.success(t('annual.pdfReady'))
      } else {
        const { exportAnnualExcel } = await import('@/lib/export/financialExcel')
        await exportAnnualExcel(annualBudget, expenseList, capexProjects, currentProperty.name)
        toast.success(t('annual.excelReady'))
      }
    } catch (err) {
      console.error(err)
      toast.error(t('annual.exportFail'))
    } finally {
      setExporting(null)
    }
  }

  const handleApprove = () => {
    updateAnnualBudget({ status: 'approved', approvedBy: 'thiago' })
    toast.success(t('annual.approved'))
  }

  const usedPct = Math.round((yearSpent / Math.max(yearBudget, 1)) * 100)

  return (
    <div className="space-y-5">
      {/* Header card */}
      <div className="card-luxury p-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className={cn('text-[11px] font-medium px-2.5 py-0.5 rounded-full border', statusStyle[annualBudget.status])}>
                {t(`annual.status.${annualBudget.status}`)}
              </span>
            </div>
            <h2 className="font-display text-[26px] leading-tight tracking-[-0.02em] text-ink-700">
              {t('annual.title')} <span className="text-ink-300">·</span> <span className="tabular-nums">{annualBudget.year}</span>
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-5 mt-5">
              <div>
                <p className="mono-label">{t('annual.totalYear')}</p>
                <p className="font-display text-[24px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
                  <CountUp value={yearBudget} format={formatCurrency} />
                </p>
              </div>
              <div>
                <p className="mono-label">{t('annual.spent')}</p>
                <p className="font-display text-[24px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
                  <CountUp value={yearSpent} format={formatCurrency} />
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <div className="h-1 w-16 rounded-full bg-bone-100 overflow-hidden">
                    <div
                      className={cn('h-full rounded-full', usedPct > 100 ? 'bg-mh-alert-critical' : usedPct >= 80 ? 'bg-clay-400' : 'bg-sage-500')}
                      style={{ width: `${Math.min(usedPct, 100)}%` }}
                    />
                  </div>
                  <span className="font-mono text-[10.5px] text-ink-400 tabular-nums">{usedPct}%</span>
                </div>
              </div>
              <div>
                <p className="mono-label">{t('annual.capexProvisions')}</p>
                <p className="font-display text-[24px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
                  <CountUp value={capexTotal} format={formatCurrency} />
                </p>
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-2 items-stretch w-full sm:w-auto">
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              disabled={exporting !== null}
              className="cc-btn-secondary !px-4 !py-2 !text-xs"
            >
              {exporting === 'pdf' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <FileText size={14} strokeWidth={1.5} />}
              {exporting === 'pdf' ? t('annual.pdfGenerating') : t('annual.exportPdf')}
            </button>
            <button
              type="button"
              onClick={() => handleExport('excel')}
              disabled={exporting !== null}
              className="cc-btn-secondary !px-4 !py-2 !text-xs"
            >
              {exporting === 'excel' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <FileSpreadsheet size={14} strokeWidth={1.5} />}
              {exporting === 'excel' ? t('annual.excelGenerating') : t('annual.exportExcel')}
            </button>
            {canApprove && annualBudget.status === 'pending_approval' && (
              <button
                type="button"
                onClick={handleApprove}
                className="cc-btn-primary !px-4 !py-2 !text-xs"
              >
                <Check size={14} strokeWidth={1.5} />
                {t('annual.approve')}
              </button>
            )}
          </div>
        </div>
      </div>

      <AnnualMatrix budget={annualBudget} />
      <BudgetWaterfall budget={annualBudget} />
    </div>
  )
}
