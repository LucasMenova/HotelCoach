'use client'

import Link from 'next/link'
import { TrendingDown, TrendingUp, CheckCircle2, ChevronRight, Sparkles } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { formatCurrency } from '@/lib/utils'
import type { MonthlyDigest, MonthlyDigestHighlight } from '@/lib/types'

const HIGHLIGHT_ICONS: Record<MonthlyDigestHighlight['type'], React.ReactNode> = {
  saving: <TrendingDown size={14} strokeWidth={1.5} className="text-sage-600" />,
  overrun: <TrendingUp size={14} strokeWidth={1.5} className="text-status-alert-dot" />,
  capex_milestone: <CheckCircle2 size={14} strokeWidth={1.5} className="text-status-progress" />,
}

export function MonthlyDigestCard({ digest }: { digest: MonthlyDigest }) {
  const { t } = useTheme()
  return (
    <Link
      href={`/owner/digest/${digest.month}`}
      className="card-luxury p-5 block hover:shadow-luxury-md transition-shadow group"
    >
      <div className="flex items-center gap-2 mb-3">
        <Sparkles size={14} strokeWidth={1.5} className="text-sage-500" />
        <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium">
          {t('digest.title')}
        </p>
        <span className="text-[10px] text-ink-300 ml-auto">{digest.month}</span>
      </div>

      <div className="flex items-baseline gap-3 mb-3">
        <p className="font-display text-2xl text-ink-700">{formatCurrency(digest.totalSpent)}</p>
        <span className="text-xs text-ink-500">
          {digest.budgetUsagePct.toFixed(0)}% {t('digest.budgetUsage')}
        </span>
      </div>

      {digest.highlights.length > 0 && (
        <div className="space-y-1.5 border-t border-bone-100 pt-3">
          {digest.highlights.slice(0, 3).map((h, i) => (
            <div key={i} className="flex items-center gap-2">
              {HIGHLIGHT_ICONS[h.type]}
              <p className="text-xs text-ink-500 flex-1 min-w-0">
                <span className="text-ink-500 font-medium">{t(`digest.highlight.${h.type}`)}:</span>{' '}
                {h.title}
              </p>
              {h.amount !== undefined && (
                <span className="text-xs text-ink-600 font-medium flex-shrink-0">
                  {formatCurrency(h.amount)}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-end mt-3 text-xs text-sage-600 group-hover:text-sage-700">
        {t('digest.viewMonth')} <ChevronRight size={12} strokeWidth={1.5} />
      </div>
    </Link>
  )
}
