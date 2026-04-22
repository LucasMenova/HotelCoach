'use client'

import { useState } from 'react'
import { Download, FileSpreadsheet, FileText, Check } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { useProperty } from '@/contexts/PropertyContext'
import { cn, formatCurrency } from '@/lib/utils'
import { AnnualMatrix } from './AnnualMatrix'
import { BudgetWaterfall } from './BudgetWaterfall'
import toast from 'react-hot-toast'
import type { AnnualBudget, AnnualBudgetStatus } from '@/lib/types'

const statusStyle: Record<AnnualBudgetStatus, string> = {
  draft: 'bg-bone-100 text-ink-500 border-bone-200',
  pending_approval: 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  approved: 'bg-status-ready-soft text-status-ready-text border-status-ready-border',
}

export function AnnualTab({ canApprove = false }: { canApprove?: boolean }) {
  const { t } = useTheme()
  const { annualBudget, capexProjects, expenseList, updateAnnualBudget } = useData()
  const { currentProperty } = useProperty()
  const [exporting, setExporting] = useState<'pdf' | 'excel' | null>(null)

  if (!annualBudget) {
    return (
      <div className="card-luxury p-8 text-center">
        <p className="font-display text-base text-ink-600 mb-1">{t('annual.title')}</p>
        <p className="text-xs text-ink-400">—</p>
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

  return (
    <div className="space-y-5">
      {/* Header card */}
      <div className="card-luxury p-5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className={cn('text-xs font-medium px-2 py-0.5 rounded-full border', statusStyle[annualBudget.status])}>
                {t(`annual.status.${annualBudget.status}`)}
              </span>
            </div>
            <h2 className="font-display text-xl text-ink-700">{t('annual.title')} · {annualBudget.year}</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mt-4">
              <div>
                <p className="text-[10px] uppercase text-ink-400">{t('annual.totalYear')}</p>
                <p className="font-display text-xl text-ink-700">{formatCurrency(yearBudget)}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-ink-400">{t('annual.spent')}</p>
                <p className="font-display text-xl text-ink-700">{formatCurrency(yearSpent)}</p>
                <p className="text-[10px] text-ink-400">{Math.round((yearSpent / Math.max(yearBudget, 1)) * 100)}%</p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-ink-400">{t('annual.capexProvisions')}</p>
                <p className="font-display text-xl text-ink-700">{formatCurrency(capexTotal)}</p>
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-2 items-stretch w-full sm:w-auto">
            <button
              onClick={() => handleExport('pdf')}
              disabled={exporting !== null}
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-bone-200 text-ink-500 hover:bg-bone-50 text-xs font-medium transition-colors disabled:opacity-40"
            >
              <FileText size={14} strokeWidth={1.5} />
              {exporting === 'pdf' ? t('annual.pdfGenerating') : t('annual.exportPdf')}
            </button>
            <button
              onClick={() => handleExport('excel')}
              disabled={exporting !== null}
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-bone-200 text-ink-500 hover:bg-bone-50 text-xs font-medium transition-colors disabled:opacity-40"
            >
              <FileSpreadsheet size={14} strokeWidth={1.5} />
              {exporting === 'excel' ? t('annual.excelGenerating') : t('annual.exportExcel')}
            </button>
            {canApprove && annualBudget.status === 'pending_approval' && (
              <button
                onClick={handleApprove}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sage-500 hover:bg-sage-600 text-white text-xs font-medium transition-colors"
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
