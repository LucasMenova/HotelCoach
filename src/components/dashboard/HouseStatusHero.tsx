// HouseStatusHero — the "calm" take on property readiness.
//
// One sentence distilled from the semaphore state + a row of dots (one
// per area), replacing the old 6-tile grid that sat at the top of the
// owner home and screamed color at the morador. The grid still lives at
// /owner/readiness for the drill-down; this is the calm summary.
//
// Empty-dataset safe: if the semaphore array hasn't hydrated yet (fresh
// login, DB still fetching), it shows neutral dots and a generic "A casa
// está sendo monitorada" line so the morador never sees a blank square.

import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { StatusDot, type StatusTone } from './StatusDot'
import { useTheme } from '@/contexts/ThemeContext'
import type { SemaphoreArea } from '@/lib/types'

interface Props {
  areas: SemaphoreArea[]
}

function statusToTone(status: SemaphoreArea['status']): StatusTone {
  if (status === 'green') return 'ready'
  if (status === 'yellow') return 'attention'
  if (status === 'red') return 'alert'
  return 'neutral'
}

export function HouseStatusHero({ areas }: Props) {
  const { t } = useTheme()

  const attention = areas.filter((a) => a.status !== 'green').length
  const total = areas.length

  // The sentence: "ready" when everyone's green, otherwise the first
  // problem area's name prefixed by attention count. Keeps editorial
  // voice (see brand book §1 "Voz").
  const sentence =
    total === 0
      ? t('owner.houseMonitored')
      : attention === 0
      ? t('owner.houseReady')
      : t('owner.houseAttention').replace('{count}', attention.toString())

  const summary =
    total === 0
      ? null
      : `${total - attention}/${total} ${t('owner.areasOk').toLowerCase()}${
          attention > 0 ? ` · ${attention} ${t('owner.attention').toLowerCase()}` : ''
        }`

  return (
    <section
      aria-labelledby="house-status-title"
      className="rounded-cc-lg border border-bone-200 bg-bone-50 p-6 md:p-7"
    >
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
        <div className="flex-1">
          <p className="cc-kicker mb-2">{t('readiness.title')}</p>
          <h2
            id="house-status-title"
            className="font-display text-ink-700 text-[28px] md:text-cc-display-sm leading-tight tracking-[-0.015em]"
          >
            {sentence}
            <em className="text-clay-300 not-italic">.</em>
          </h2>
          {summary ? (
            <p className="text-[13px] text-cc-text-muted mt-2">{summary}</p>
          ) : null}
        </div>

        <Link
          href="/owner/readiness"
          className="text-[12.5px] text-sage-600 hover:text-sage-500 transition-colors inline-flex items-center gap-1 shrink-0 self-start md:self-end"
        >
          {t('owner.viewByArea')}
          <ChevronRight size={13} strokeWidth={1.5} />
        </Link>
      </div>

      {/* Dot row — one per area. Preserves ordering from DataContext so the
          operator's mental model ("first card is cozinha, then piscina...")
          transfers from the old grid. */}
      {total > 0 ? (
        <div className="flex items-center gap-3 mt-5 flex-wrap">
          {areas.map((a) => (
            <span
              key={a.id}
              className="inline-flex items-center gap-2 text-[11px] text-ink-500"
              title={`${a.name}: ${a.summary ?? a.status}`}
            >
              <StatusDot tone={statusToTone(a.status)} aria-label={`${a.name}: ${a.status}`} />
              <span>{a.name}</span>
            </span>
          ))}
        </div>
      ) : null}
    </section>
  )
}
