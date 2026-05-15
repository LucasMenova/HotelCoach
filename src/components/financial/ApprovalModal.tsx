'use client'

import { useState } from 'react'
import { Check, X, ChevronLeft, ChevronRight, HelpCircle, TrendingDown } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { useTheme } from '@/contexts/ThemeContext'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { cn, formatCurrency, expenseCategoryKey } from '@/lib/utils'
import type { PurchaseApproval } from '@/lib/types'

interface ApprovalModalProps {
  open: boolean
  approval: PurchaseApproval
  onClose: () => void
  onApprove?: (id: string, comment?: string) => void
  onReject?: (id: string, comment: string) => void
  onRequestInfo?: (id: string, comment: string) => void
}

type Action = 'approve' | 'reject' | 'requestInfo'

export function ApprovalModal({ open, approval, onClose, onApprove, onReject, onRequestInfo }: ApprovalModalProps) {
  const { t } = useTheme()
  const { formatRelative } = useLocalizedFormatters()
  const [photoIdx, setPhotoIdx] = useState(0)
  const [pending, setPending] = useState<Action | null>(null)
  const [comment, setComment] = useState('')
  const [loading, setLoading] = useState(false)

  const photos = approval.photoUrls || []
  const isCapex = approval.expenseType === 'capex'

  const reset = () => {
    setPending(null)
    setComment('')
    setPhotoIdx(0)
  }

  const handleClose = () => {
    reset()
    onClose()
  }

  // Latência zero — sem `setTimeout` decorativo (regra firme).
  // O handler do parent persiste via DataContext.updateApproval que faz
  // supabase.from('purchase_approvals').update(); o tempo real já cobre
  // a percepção de "salvando".
  const submit = async () => {
    if (!pending) return
    if (pending !== 'approve' && !comment.trim()) return
    setLoading(true)
    try {
      if (pending === 'approve') await onApprove?.(approval.id, comment.trim() || undefined)
      if (pending === 'reject') await onReject?.(approval.id, comment.trim())
      if (pending === 'requestInfo') await onRequestInfo?.(approval.id, comment.trim())
    } finally {
      setLoading(false)
      reset()
      onClose()
    }
  }

  const commentRequired = pending === 'reject' || pending === 'requestInfo'

  return (
    <Modal open={open} onClose={handleClose} size="md">
      <div className="space-y-4">
        {/* Header: category + amount */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className="text-xs font-medium text-clay-400 bg-status-attention-soft border border-status-attention-border px-2 py-0.5 rounded-full">
                {t(expenseCategoryKey(approval.category))}
              </span>
              {isCapex && (
                <span className="text-xs font-medium text-sage-700 bg-sage-50 border border-sage-200 px-2 py-0.5 rounded-full">
                  {t('financial.capex')}
                </span>
              )}
            </div>
            <h2 className="font-display text-xl text-ink-700 leading-snug">{approval.item}</h2>
            <p className="font-display text-3xl text-ink-700 mt-2">{formatCurrency(approval.amount)}</p>
            <p className="text-xs text-ink-400 mt-1">
              {t('approval.requestedBy')} {approval.requestedBy === 'fernanda' ? 'Fernanda' : approval.requestedBy} · {formatRelative(approval.requestedAt)}
            </p>
          </div>
        </div>

        {/* Photos carousel */}
        {photos.length > 0 && (
          <div className="relative rounded-xl overflow-hidden bg-bone-50 aspect-[4/3]">
            <img
              key={photoIdx}
              src={photos[photoIdx]}
              alt={`${approval.item} ${photoIdx + 1}/${photos.length}`}
              className="w-full h-full object-cover"
            />
            {photos.length > 1 && (
              <>
                <button
                  onClick={() => setPhotoIdx(i => (i - 1 + photos.length) % photos.length)}
                  className="absolute left-2 top-1/2 -translate-y-1/2 bg-white/90 rounded-full p-1.5 shadow-luxury hover:bg-white"
                  aria-label="Previous photo"
                >
                  <ChevronLeft size={16} strokeWidth={1.5} className="text-ink-600" />
                </button>
                <button
                  onClick={() => setPhotoIdx(i => (i + 1) % photos.length)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 bg-white/90 rounded-full p-1.5 shadow-luxury hover:bg-white"
                  aria-label="Next photo"
                >
                  <ChevronRight size={16} strokeWidth={1.5} className="text-ink-600" />
                </button>
                <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex gap-1">
                  {photos.map((_, i) => (
                    <span
                      key={i}
                      className={cn('w-1.5 h-1.5 rounded-full', i === photoIdx ? 'bg-white' : 'bg-white/50')}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Business case / justification */}
        <div className="bg-bone-50 rounded-xl p-4">
          <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium mb-1.5">
            {t('approval.justification')}
          </p>
          <p className="text-sm text-ink-500 leading-relaxed">{approval.justification}</p>
        </div>

        {/* Financial comparison (if available) */}
        {(approval.projectedSavings || approval.paybackMonths) && (
          <div className="grid grid-cols-2 gap-3">
            {approval.projectedSavings !== undefined && (
              <div className="card-luxury p-3">
                <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium">
                  {t('approval.projectedSavings')}
                </p>
                <p className="font-display text-lg text-sage-700 mt-1 flex items-center gap-1">
                  <TrendingDown size={14} strokeWidth={1.5} /> {formatCurrency(approval.projectedSavings)}
                </p>
              </div>
            )}
            {approval.paybackMonths !== undefined && (
              <div className="card-luxury p-3">
                <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium">
                  {t('approval.paybackMonths')}
                </p>
                <p className="font-display text-lg text-ink-700 mt-1">
                  {approval.paybackMonths} <span className="text-xs font-sans text-ink-400">{t('approval.months')}</span>
                </p>
              </div>
            )}
          </div>
        )}

        {/* Supplier */}
        {approval.supplierName && (
          <p className="text-xs text-ink-400">
            <span className="font-medium text-ink-500">{t('approval.supplier')}:</span> {approval.supplierName}
          </p>
        )}

        {/* Comment textarea (shown when action selected) */}
        {pending && (
          <div className="animate-[fadeIn_0.15s_ease-out]">
            <label className="text-[10px] uppercase tracking-wide text-ink-400 font-medium mb-1.5 block">
              {pending === 'requestInfo' ? t('approval.whatInfo') : t('approval.commentOptional')}
              {commentRequired && <span className="text-status-alert-dot ml-1">*</span>}
            </label>
            <textarea
              value={comment}
              onChange={e => setComment(e.target.value)}
              rows={3}
              placeholder={
                pending === 'approve'
                  ? t('approval.commentOptional')
                  : pending === 'reject'
                    ? t('approval.rejectReason')
                    : t('approval.requestInfoPlaceholder')
              }
              className="w-full px-3 py-2 border border-bone-200 rounded-lg text-sm bg-white focus:outline-none focus:border-sage-400 resize-none"
              autoFocus
            />
          </div>
        )}
      </div>

      {/* Footer actions */}
      <div className="mt-4">
        {!pending ? (
          <div className="flex gap-2 flex-col md:flex-row md:flex-wrap">
            <button
              onClick={() => setPending('approve')}
              disabled={approval.status !== 'pending'}
              className="cc-btn-primary md:flex-1 w-full justify-center disabled:opacity-40"
            >
              <Check size={16} strokeWidth={1.5} />
              {t('approvals.approve')}
            </button>
            <button
              onClick={() => setPending('requestInfo')}
              disabled={approval.status !== 'pending'}
              className="md:flex-1 w-full py-3 rounded-xl border border-bone-200 text-ink-500 hover:bg-bone-50 text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
            >
              <HelpCircle size={16} strokeWidth={1.5} />
              {t('approval.requestInfo')}
            </button>
            <button
              onClick={() => setPending('reject')}
              disabled={approval.status !== 'pending'}
              className="md:flex-1 w-full py-3 rounded-xl border border-status-alert-border text-status-alert hover:bg-status-alert-soft text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
            >
              <X size={16} strokeWidth={1.5} />
              {t('approvals.reject')}
            </button>
          </div>
        ) : (
          <div className="flex gap-2">
            <button
              onClick={() => { setPending(null); setComment('') }}
              disabled={loading}
              className="flex-1 py-3 rounded-xl border border-bone-200 text-ink-500 hover:bg-bone-50 text-sm font-medium transition-colors disabled:opacity-40"
            >
              {t('cancel')}
            </button>
            <button
              onClick={submit}
              disabled={loading || (commentRequired && !comment.trim())}
              className={cn(
                'flex-1 py-3 rounded-xl text-white text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2',
                pending === 'approve' ? 'bg-sage-500 hover:bg-sage-600' :
                pending === 'reject' ? 'bg-status-alert-soft0 hover:bg-red-600' :
                'bg-ink-600 hover:bg-ink-700',
              )}
            >
              {loading ? t('approval.approving') : t('approval.confirm')}
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
