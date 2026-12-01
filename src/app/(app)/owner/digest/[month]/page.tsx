'use client'

import { useParams, useRouter } from 'next/navigation'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { ArrowLeft, TrendingDown, TrendingUp, CheckCircle2 } from 'lucide-react'
import { cn, formatCurrency } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import type { MonthlyDigestHighlight } from '@/lib/types'

const icon: Record<MonthlyDigestHighlight['type'], React.ReactNode> = {
  saving: <TrendingDown size={16} strokeWidth={1.5} />,
  overrun: <TrendingUp size={16} strokeWidth={1.5} />,
  capex_milestone: <CheckCircle2 size={16} strokeWidth={1.5} />,
}

const tone: Record<MonthlyDigestHighlight['type'], string> = {
  saving: 'bg-sage-50 border-sage-200 text-sage-600',
  overrun: 'bg-status-alert-soft border-status-alert-border text-status-alert-text',
  capex_milestone: 'bg-clay-50 border-clay-200 text-clay-600',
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
    <div>
      <Header title={t('digest.title')} />
      <div className="px-4 md:px-8 py-8 md:py-10 max-w-3xl mx-auto">
        <button
          type="button"
          onClick={() => router.back()}
          className="group cc-btn-ghost !px-3 !py-1.5 mb-5 -ml-1"
        >
          <ArrowLeft size={16} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
          {t('digest.viewAll')}
        </button>

        {!digest ? (
          <div className="card-luxury">
            <EmptyState title={t('digest.none')} meta={month} />
          </div>
        ) : (
          <>
            <Reveal>
              <div className="card-luxury p-6 md:p-8 mb-5">
                <p className="kicker">
                  {t('digest.title')} · <span className="tabular-nums">{digest.month}</span>
                </p>
                <p className="font-display text-[42px] md:text-[52px] leading-none tracking-[-0.03em] text-ink-700 mt-4 tabular-nums">
                  <CountUp value={digest.totalSpent} format={formatCurrency} />
                </p>
                <div className="mt-4 flex items-center gap-3">
                  <div className="h-1.5 w-32 rounded-full bg-bone-100 overflow-hidden">
                    <div
                      className={cn(
                        'h-full rounded-full',
                        digest.budgetUsagePct > 100 ? 'bg-mh-alert-critical' : digest.budgetUsagePct >= 80 ? 'bg-clay-400' : 'bg-sage-500',
                      )}
                      style={{ width: `${Math.min(digest.budgetUsagePct, 100)}%` }}
                    />
                  </div>
                  <p className="text-sm text-ink-500">
                    <span className="font-mono tabular-nums">{digest.budgetUsagePct.toFixed(0)}%</span> {t('digest.budgetUsage')}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4 mt-6 pt-5 border-t border-bone-200">
                  <div>
                    <p className="mono-label">{t('financial.opex')}</p>
                    <p className="font-display text-[22px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
                      <CountUp value={digest.opex} format={formatCurrency} />
                    </p>
                  </div>
                  <div>
                    <p className="mono-label">{t('financial.capex')}</p>
                    <p className="font-display text-[22px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
                      <CountUp value={digest.capex} format={formatCurrency} />
                    </p>
                  </div>
                </div>

                <p className="mono-label mt-6">
                  {t('digest.generatedAt')} {formatDate(digest.generatedAt)}
                </p>
              </div>
            </Reveal>

            {digest.highlights.length > 0 && (
              <div className="space-y-3">
                {digest.highlights.map((h, i) => (
                  <div key={i} className="card-luxury p-5 flex items-start gap-4">
                    <span className={cn('inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border', tone[h.type])}>
                      {icon[h.type]}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="kicker mb-1">
                        {t(`digest.highlight.${h.type}`)}
                      </p>
                      <p className="font-medium text-ink-700">{h.title}</p>
                      {h.context && <p className="text-xs text-ink-400 mt-1 leading-relaxed">{h.context}</p>}
                    </div>
                    {h.amount !== undefined && (
                      <p className="font-display text-[20px] leading-none tracking-[-0.015em] text-ink-700 flex-shrink-0 tabular-nums">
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
