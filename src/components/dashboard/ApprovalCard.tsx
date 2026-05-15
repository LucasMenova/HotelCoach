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
          onClick={() => setModalOpen(true)}
          className="w-full p-4 text-left cursor-pointer hover:bg-bone-50/40 transition-colors"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className="text-xs font-medium text-clay-400 bg-status-attention-soft border border-status-attention-border px-2 py-0.5 rounded-full">
                  {t(expenseCategoryKey(approval.category))}
                </span>
                {isCapex && (
                  <span className="text-xs font-medium text-sage-700 bg-sage-50 border border-sage-200 px-2 py-0.5 rounded-full">
                    {t('financial.capex')}
                  </span>
                )}
              </div>
              <h3 className="font-medium text-ink-600 text-sm">{approval.item}</h3>
              <p className="font-display text-xl text-ink-700 mt-1">{formatCurrency(approval.amount)}</p>
              <p className="text-xs text-ink-400 mt-1">
                {t('approval.requestedBy')} {approval.requestedBy === 'fernanda' ? 'Fernanda' : approval.requestedBy} · {formatRelative(approval.requestedAt)}
              </p>
            </div>
            {hasDetail && (
              <span className="p-1 text-ink-300 flex-shrink-0">
                <Eye size={14} strokeWidth={1.5} />
              </span>
            )}
          </div>
        </button>

        {approval.status === 'pending' && (
          <div className="px-4 pb-4 flex gap-2">
            <button
              onClick={quickReject}
              disabled={loading !== null}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg border border-status-alert-border text-status-alert text-sm font-medium hover:bg-status-alert-soft transition-colors disabled:opacity-50"
            >
              <X size={14} strokeWidth={1.5} />
              {loading === 'reject' ? t('approval.rejecting') : t('approvals.reject')}
            </button>
            <button
              onClick={quickApprove}
              disabled={loading !== null}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-sage-500 text-white text-sm font-medium hover:bg-sage-600 transition-colors disabled:opacity-50"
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
