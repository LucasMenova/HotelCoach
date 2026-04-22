// PendingApprovalsCard — the one block on owner home that actually
// requires action. Replaces the old 2-column ApprovalCard grid.
//
// Shows up to 3 pending approvals as compact rows (icon + item + amount),
// the total R$, and a single "Revisar todas" primary CTA that goes to
// /owner/approvals where the morador can approve/reject with details.
//
// Design call: we REMOVED per-row approve/reject buttons here. The
// audit said "owner home creates anxiety" — giving ambient authority
// without context (just a line item + R$) leads to rubber-stamping.
// All real decisions move to /owner/approvals which shows justification,
// photos, historical budget context, etc.

import Link from 'next/link'
import { DollarSign, ChevronRight } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { formatCurrency } from '@/lib/utils'
import type { PurchaseApproval } from '@/lib/types'

interface Props {
  approvals: PurchaseApproval[]
  total: number
  lastUpdatedLabel?: string
}

export function PendingApprovalsCard({ approvals, total, lastUpdatedLabel }: Props) {
  const { t } = useTheme()
  const shown = approvals.slice(0, 3)
  const extra = approvals.length - shown.length

  return (
    <section
      aria-labelledby="pending-approvals-title"
      className="rounded-cc-lg border-2 border-sage-200 bg-sage-50 p-6"
    >
      <div className="flex items-baseline justify-between gap-3 mb-4 flex-wrap">
        <div>
          <p className="cc-kicker text-sage-600 mb-1">{t('owner.pendingApprovals')}</p>
          <h2
            id="pending-approvals-title"
            className="font-display text-ink-700 text-[22px] leading-tight"
          >
            {t('owner.pendingApprovals.title')
              .replace('{count}', approvals.length.toString())
              .replace('{total}', formatCurrency(total))}
            <em className="text-clay-300 not-italic">.</em>
          </h2>
        </div>
      </div>

      <ul className="divide-y divide-sage-100">
        {shown.map((a) => (
          <li key={a.id} className="py-2.5 flex items-center gap-3">
            <span className="w-8 h-8 rounded-full bg-sage-100 flex items-center justify-center shrink-0">
              <DollarSign size={14} strokeWidth={1.5} className="text-sage-600" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[13.5px] text-ink-600 font-medium truncate">
                {a.item}
              </span>
              {a.supplierName ? (
                <span className="block text-[11px] text-cc-text-muted truncate">
                  {a.supplierName}
                </span>
              ) : null}
            </span>
            <span className="font-mono text-[12.5px] text-ink-500 tabular-nums shrink-0">
              {formatCurrency(a.amount)}
            </span>
          </li>
        ))}
        {extra > 0 ? (
          <li className="py-2 text-[11.5px] text-cc-text-muted italic">
            + {extra} {extra === 1 ? t('owner.moreApproval') : t('owner.moreApprovals')}
          </li>
        ) : null}
      </ul>

      <div className="mt-5 flex items-center justify-between gap-3 flex-wrap">
        <Link
          href="/owner/approvals"
          className="cc-btn-primary !bg-sage-600 hover:!bg-sage-500 inline-flex items-center gap-1.5"
        >
          {t('owner.pendingApprovals.cta')}
          <ChevronRight size={13} strokeWidth={1.5} />
        </Link>
        {lastUpdatedLabel ? (
          <span className="font-mono text-[10.5px] text-sage-600/80">{lastUpdatedLabel}</span>
        ) : null}
      </div>
    </section>
  )
}
