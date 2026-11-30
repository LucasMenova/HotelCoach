'use client'

import Link from 'next/link'
import { TrendingDown, TrendingUp, CheckCircle2, ChevronRight, Sparkles } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { formatCurrency } from '@/lib/utils'
import type { MonthlyDigest, MonthlyDigestHighlight } from '@/lib/types'
import { CountUp } from '@/components/fx/Motion'

const HIGHLIGHT_ICONS: Record<MonthlyDigestHighlight['type'], React.ReactNode> = {
  saving: <TrendingDown size={14} strokeWidth={1.5} className="text-sage-600" />,
  overrun: <TrendingUp size={14} strokeWidth={1.5} className="text-status-alert" />,
  capex_milestone: <CheckCircle2 size={14} strokeWidth={1.5} className="text-clay-500" />,
}

export function MonthlyDigestCard({ digest }: { digest: MonthlyDigest }) {
  const { t } = useTheme()
  return (
    <Link
      href={`/owner/digest/${digest.month}`}
      className="card-luxury p-6 block hover:border-sage-300/60 group"
    >
      <div className="flex items-center gap-2 mb-4">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-sage-50 border border-sage-200 text-sage-600">
          <Sparkles size={14} strokeWidth={1.5} />
        </span>
        <p className="kicker">
          {t('digest.title')}
        </p>
        <span className="mono-label ml-auto">{digest.month}</span>
      </div>

      <div className="flex items-baseline gap-3 mb-4 flex-wrap">
        <p className="font-display text-[30px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
          <CountUp value={digest.totalSpent} format={formatCurrency} />
        </p>
        <span className="font-mono text-[11px] text-ink-400 tabular-nums">
          {digest.budgetUsagePct.toFixed(0)}% {t('digest.budgetUsage')}
        </span>
      </div>

      {digest.highlights.length > 0 && (
        <div className="space-y-2 border-t border-bone-200 pt-4">
          {digest.highlights.slice(0, 3).map((h, i) => (
            <div key={i} className="flex items-center gap-2.5">
              {HIGHLIGHT_ICONS[h.type]}
              <p className="text-xs text-ink-500 flex-1 min-w-0 truncate">
                <span className="text-ink-700 font-medium">{t(`digest.highlight.${h.type}`)}:</span>{' '}
                {h.title}
              </p>
              {h.amount !== undefined && (
                <span className="text-xs text-ink-700 font-medium flex-shrink-0 tabular-nums">
                  {formatCurrency(h.amount)}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-end gap-1 mt-4 text-xs text-sage-600 transition-colors duration-mh-fast ease-mh group-hover:text-sage-500">
        {t('digest.viewMonth')}
        <ChevronRight size={12} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
      </div>
    </Link>
  )
}
