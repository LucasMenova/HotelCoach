'use client'

import { useParams, useRouter } from 'next/navigation'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { ArrowLeft, TrendingDown, TrendingUp, CheckCircle2, Sparkles } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import type { MonthlyDigestHighlight } from '@/lib/types'

const icon: Record<MonthlyDigestHighlight['type'], React.ReactNode> = {
  saving: <TrendingDown size={16} strokeWidth={1.5} className="text-sage-600" />,
  overrun: <TrendingUp size={16} strokeWidth={1.5} className="text-status-alert-dot" />,
  capex_milestone: <CheckCircle2 size={16} strokeWidth={1.5} className="text-status-progress" />,
}

export default function DigestDetailPage() {
  const params = useParams()
  const router = useRouter()
  const { t } = useTheme()
  const { digests } = useData()
  const { formatDate } = useLocalizedFormatters()
  const month = params.month as string
  const digest = digests.find(d => d.month === month)

  return (
    <div className="page-enter">
      <Header title={t('digest.title')} />
      <div className="px-4 md:px-8 py-6 max-w-3xl mx-auto">
        <button
          onClick={() => router.back()}
          className="flex items-center gap-2 text-sm text-ink-400 hover:text-ink-500 mb-4"
        >
          <ArrowLeft size={16} strokeWidth={1.5} /> {t('digest.viewAll')}
        </button>

        {!digest ? (
          <div className="card-luxury p-8 text-center">
            <Sparkles size={22} strokeWidth={1.5} className="mx-auto text-ink-300 mb-2" />
            <p className="font-display text-base text-ink-600">{t('digest.none')}</p>
          </div>
        ) : (
          <>
            <div className="card-luxury p-5 mb-5">
              <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium">
                {t('digest.title')} · {digest.month}
              </p>
              <p className="font-display text-3xl text-ink-700 mt-2">
                {formatCurrency(digest.totalSpent)}
              </p>
              <p className="text-sm text-ink-500 mt-1">
                {digest.budgetUsagePct.toFixed(0)}% {t('digest.budgetUsage')}
              </p>

              <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-bone-100">
                <div>
                  <p className="text-[10px] uppercase text-ink-400">{t('financial.opex')}</p>
                  <p className="font-display text-lg text-ink-700 mt-0.5">{formatCurrency(digest.opex)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-ink-400">{t('financial.capex')}</p>
                  <p className="font-display text-lg text-ink-700 mt-0.5">{formatCurrency(digest.capex)}</p>
                </div>
              </div>

              <p className="text-[10px] text-ink-400 italic mt-4">
                {t('digest.generatedAt')} {formatDate(digest.generatedAt)}
              </p>
            </div>

            {digest.highlights.length > 0 && (
              <div className="space-y-3">
                {digest.highlights.map((h, i) => (
                  <div key={i} className="card-luxury p-4 flex items-start gap-3">
                    <span className="mt-0.5">{icon[h.type]}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[10px] uppercase tracking-wide text-ink-400 font-medium mb-0.5">
                        {t(`digest.highlight.${h.type}`)}
                      </p>
                      <p className="font-medium text-ink-600">{h.title}</p>
                      {h.context && <p className="text-xs text-ink-500 mt-0.5">{h.context}</p>}
                    </div>
                    {h.amount !== undefined && (
                      <p className="font-display text-lg text-ink-700 flex-shrink-0">
                        {formatCurrency(h.amount)}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
