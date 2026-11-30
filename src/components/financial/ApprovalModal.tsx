'use client'

import { useState } from 'react'
import { Check, X, ChevronLeft, ChevronRight, HelpCircle, TrendingDown, Loader2 } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { useTheme } from '@/contexts/ThemeContext'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { cn, formatCurrency, expenseCategoryKey } from '@/lib/utils'
import type { PurchaseApproval } from '@/lib/types'
import { CountUp } from '@/components/fx/Motion'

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
      <div className="space-y-5">
        {/* Header: category + amount */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-3 flex-wrap">
              <span className="cc-badge-meta">
                {t(expenseCategoryKey(approval.category))}
              </span>
              {isCapex && (
                <span className="cc-badge-passive">
                  {t('financial.capex')}
                </span>
              )}
            </div>
            <h2 className="font-display text-[22px] text-ink-700 leading-snug tracking-[-0.015em]">{approval.item}</h2>
            <p className="font-display text-[40px] leading-none tracking-[-0.025em] text-ink-700 mt-3 tabular-nums">
              <CountUp value={approval.amount} format={formatCurrency} />
            </p>
            <p className="text-xs text-ink-400 mt-2">
              {t('approval.requestedBy')} {approval.requestedBy === 'fernanda' ? 'Fernanda' : approval.requestedBy}
              <span className="font-mono text-[11px] text-ink-300"> · {formatRelative(approval.requestedAt)}</span>
            </p>
          </div>
        </div>

        {/* Photos carousel */}
        {photos.length > 0 && (
          <div className="relative rounded-[18px] overflow-hidden bg-bone-100 aspect-[4/3] border border-bone-200">
            <img
              key={photoIdx}
              src={photos[photoIdx]}
              alt={`${approval.item} ${photoIdx + 1}/${photos.length}`}
              className="w-full h-full object-cover animate-fade-in"
            />
            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setPhotoIdx(i => (i - 1 + photos.length) % photos.length)}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-bone-50/85 dark:bg-ink-700/80 backdrop-blur-md border border-bone-50/60 dark:border-bone-100/15 text-ink-600 shadow-glass transition hover:bg-bone-50 dark:hover:bg-ink-700"
                  aria-label="Foto anterior"
                >
                  <ChevronLeft size={16} strokeWidth={1.5} />
                </button>
                <button
                  type="button"
                  onClick={() => setPhotoIdx(i => (i + 1) % photos.length)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-bone-50/85 dark:bg-ink-700/80 backdrop-blur-md border border-bone-50/60 dark:border-bone-100/15 text-ink-600 shadow-glass transition hover:bg-bone-50 dark:hover:bg-ink-700"
                  aria-label="Próxima foto"
                >
                  <ChevronRight size={16} strokeWidth={1.5} />
                </button>
                <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex gap-1.5 rounded-full bg-ink-900/35 px-2 py-1 backdrop-blur-sm">
                  {photos.map((_, i) => (
                    <span
                      key={i}
                      className={cn('h-1.5 rounded-full transition-all duration-mh-base ease-mh', i === photoIdx ? 'w-4 bg-bone-50' : 'w-1.5 bg-bone-50/50')}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Business case / justification */}
        <div className="bg-bone-100 rounded-[16px] p-4">
          <p className="mono-label mb-2">
            {t('approval.justification')}
          </p>
          <p className="text-sm text-ink-600 leading-relaxed">{approval.justification}</p>
        </div>

        {/* Financial comparison (if available) */}
        {(approval.projectedSavings || approval.paybackMonths) && (
          <div className="grid grid-cols-2 gap-3">
            {approval.projectedSavings !== undefined && (
              <div className="card-luxury p-4">
                <p className="mono-label">
                  {t('approval.projectedSavings')}
                </p>
                <p className="font-display text-[22px] leading-none text-sage-600 mt-2 flex items-center gap-1.5 tabular-nums">
                  <TrendingDown size={15} strokeWidth={1.5} /> {formatCurrency(approval.projectedSavings)}
                </p>
              </div>
            )}
            {approval.paybackMonths !== undefined && (
              <div className="card-luxury p-4">
                <p className="mono-label">
                  {t('approval.paybackMonths')}
                </p>
                <p className="font-display text-[22px] leading-none text-ink-700 mt-2 tabular-nums">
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
          <div className="animate-slide-up">
            <label htmlFor="approval-comment" className="cc-label">
              {pending === 'requestInfo' ? t('approval.whatInfo') : t('approval.commentOptional')}
              {commentRequired && <span className="text-status-alert ml-1">*</span>}
            </label>
            <textarea
              id="approval-comment"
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
              className="input resize-none"
              autoFocus
            />
          </div>
        )}
      </div>

      {/* Footer actions */}
      <div className="mt-6">
        {!pending ? (
          <div className="flex gap-2 flex-col md:flex-row md:flex-wrap">
            <button
              type="button"
              onClick={() => setPending('approve')}
              disabled={approval.status !== 'pending'}
              className="cc-btn-primary md:flex-1 w-full !py-3"
            >
              <Check size={16} strokeWidth={1.5} />
              {t('approvals.approve')}
            </button>
            <button
              type="button"
              onClick={() => setPending('requestInfo')}
              disabled={approval.status !== 'pending'}
              className="cc-btn-secondary md:flex-1 w-full !py-3"
            >
              <HelpCircle size={16} strokeWidth={1.5} />
              {t('approval.requestInfo')}
            </button>
            <button
              type="button"
              onClick={() => setPending('reject')}
              disabled={approval.status !== 'pending'}
              className="cc-btn-secondary md:flex-1 w-full !py-3 text-status-alert-text hover:!border-status-alert-border"
            >
              <X size={16} strokeWidth={1.5} />
              {t('approvals.reject')}
            </button>
          </div>
        ) : (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => { setPending(null); setComment('') }}
              disabled={loading}
              className="cc-btn-ghost flex-1 !py-3"
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={loading || (commentRequired && !comment.trim())}
              aria-busy={loading}
              className={cn(
                'flex-1 !py-3',
                pending === 'approve' ? 'cc-btn-primary' :
                pending === 'reject' ? 'cc-btn-attention' :
                'cc-btn-secondary',
              )}
            >
              {loading ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : null}
              {loading ? t('approval.approving') : t('approval.confirm')}
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
