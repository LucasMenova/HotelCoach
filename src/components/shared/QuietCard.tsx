'use client'

// QuietCard — the ink-700 empty state from brand book §7 "quiet".
// Appears when a section has nothing to show; delivered as a calm
// editorial statement rather than "no data". Inspired by the card
// `"A casa está em silêncio."` in the brand book.
//
// Composition: ink-700 background, bone-100 copy, Fraunces italic
// headline, optional clay-300 accent word.

import clsx from 'clsx'

interface QuietCardProps {
  kicker?: string              // e.g. "Nada requer você"
  headline: string             // e.g. "A casa está"
  /** Italic clay accent after headline, e.g. "em silêncio." */
  accent?: string
  subline?: string             // e.g. "Fernanda está de plantão."
  className?: string
}

export function QuietCard({ kicker, headline, accent, subline, className }: QuietCardProps) {
  return (
    <div
      className={clsx(
        'rounded-cc-lg p-7 bg-ink-700 text-bone-100',
        'transition duration-cc-base ease-cc-out',
        className,
      )}
    >
      {kicker ? (
        <p className="cc-kicker mb-3 text-bone-400 tracking-[0.22em]">{kicker}</p>
      ) : null}
      <p className="font-display text-[26px] leading-[1.2] text-bone-50">
        {headline}
        {accent ? <em className="text-clay-300 ml-1.5">{accent}</em> : null}
      </p>
      {subline ? (
        <p className="text-[13px] text-ink-200 mt-4 leading-relaxed">{subline}</p>
      ) : null}
    </div>
  )
}
