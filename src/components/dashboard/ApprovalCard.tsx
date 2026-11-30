'use client'

import { useState } from 'react'
import { Check, X, Eye } from 'lucide-react'
import { cn, formatCurrency, expenseCategoryKey } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { useTheme } from '@/contexts/ThemeContext'
import { ApprovalModal } from '@/components/financial/ApprovalModal'
import type { PurchaseApproval } from '@/lib/types'

interface ApprovalCardProps {
  approval: PurchaseApproval
  onApprove?: (id: string, comment?: string) => void
  onReject?: (id: string, comment?: string) => void
  onRequestInfo?: (id: string, comment: string) => void
}

export function ApprovalCard({ approval, onApprove, onReject, onRequestInfo }: ApprovalCardProps) {
  const { t } = useTheme()
  const { formatRelative } = useLocalizedFormatters()
  const [modalOpen, setModalOpen] = useState(false)
  const [loading, setLoading] = useState<'approve' | 'reject' | null>(null)
  const isCapex = approval.expenseType === 'capex'
  const hasDetail = (approval.photoUrls && approval.photoUrls.length > 0) || approval.projectedSavings !== undefined

  // Latência zero — sem `setTimeout` decorativo (regra firme).
  // O handler do parent (updateApproval) chama supabase.from().update()
  // que é assíncrono; o loading state já reflete o tempo real do round-trip.
  const quickApprove = async (e: React.MouseEvent) => {
    e.stopPropagation()
    setLoading('approve')
    try { await onApprove?.(approval.id) } finally { setLoading(null) }
  }

  const quickReject = async (e: React.MouseEvent) => {
    e.stopPropagation()
    setLoading('reject')
    try { await onReject?.(approval.id) } finally { setLoading(null) }
  }

  return (
    <>
      <div className="card-luxury overflow-hidden">
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="group w-full p-5 text-left cursor-pointer transition-colors duration-mh-fast ease-mh hover:bg-[var(--glass-tint)]"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-2 flex-wrap">
                <span className="cc-badge-meta">
                  {t(expenseCategoryKey(approval.category))}
                </span>
                {isCapex && (
                  <span className="cc-badge-passive">
                    {t('financial.capex')}
                  </span>
                )}
              </div>
              <h3 className="font-medium text-ink-700 text-[14px] leading-snug">{approval.item}</h3>
              <p className="font-display text-[26px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">{formatCurrency(approval.amount)}</p>
              <p className="text-xs text-ink-400 mt-2">
                {t('approval.requestedBy')} {approval.requestedBy === 'fernanda' ? 'Fernanda' : approval.requestedBy}
                <span className="font-mono text-[11px] text-ink-300"> · {formatRelative(approval.requestedAt)}</span>
              </p>
            </div>
            {hasDetail && (
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-bone-100 text-ink-400 flex-shrink-0 transition-colors group-hover:text-ink-700">
                <Eye size={14} strokeWidth={1.5} />
              </span>
            )}
          </div>
        </button>

        {approval.status === 'pending' && (
          <div className="px-5 pb-5 flex gap-2">
            <button
              type="button"
              onClick={quickReject}
              disabled={loading !== null}
              className="cc-btn-secondary flex-1 !py-2 text-status-alert-text hover:!border-status-alert-border"
            >
              <X size={14} strokeWidth={1.5} />
              {loading === 'reject' ? t('approval.rejecting') : t('approvals.reject')}
            </button>
            <button
              type="button"
              onClick={quickApprove}
              disabled={loading !== null}
              className={cn(
                'flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-full text-sm font-medium',
                'bg-sage-500 text-bone-50 border border-bone-50/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_20px_-12px_rgba(31,92,94,0.8)]',
                'transition duration-mh-fast ease-mh hover:bg-sage-600 active:scale-[0.97] disabled:opacity-50 disabled:active:scale-100',
              )}
            >
              <Check size={14} strokeWidth={1.5} />
              {loading === 'approve' ? t('approval.approving') : t('approvals.approve')}
            </button>
          </div>
        )}
      </div>

      <ApprovalModal
        open={modalOpen}
        approval={approval}
        onClose={() => setModalOpen(false)}
        onApprove={onApprove ? (id, comment) => onApprove(id, comment) : undefined}
        onReject={onReject ? (id, comment) => onReject(id, comment) : undefined}
        onRequestInfo={onRequestInfo}
      />
    </>
  )
}
