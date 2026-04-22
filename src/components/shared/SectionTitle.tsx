// SectionTitle — H2 treatment for sections inside a page.
// Smaller than PageTitle, also responsive. Optional count badge and
// action link on the right.
//
//   mobile → text-[18px]
//   md:    → text-[22px]
//   lg:    → text-[26px]  (cc-display-sm)

import clsx from 'clsx'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'

interface SectionTitleProps {
  title: string
  /** Optional italic clay accent inline after title. */
  accent?: string
  /** Right-side number/badge (e.g. "3 pendentes") */
  meta?: React.ReactNode
  /** "Ver tudo →" style link */
  viewAllHref?: string
  viewAllLabel?: string
  className?: string
}

export function SectionTitle({
  title,
  accent,
  meta,
  viewAllHref,
  viewAllLabel = 'Ver tudo',
  className,
}: SectionTitleProps) {
  return (
    <div className={clsx('flex items-baseline gap-3', className)}>
      <h2 className="font-display text-ink-700 leading-tight text-[18px] md:text-[22px] lg:text-cc-display-sm">
        {title}
        {accent ? (
          <em className="text-clay-400 not-italic font-medium ml-1.5">{accent}</em>
        ) : null}
      </h2>
      {meta ? <span className="cc-kicker text-bone-500">{meta}</span> : null}
      {viewAllHref ? (
        <Link
          href={viewAllHref}
          className="ml-auto text-[13px] text-sage-600 hover:text-sage-500 transition duration-cc-fast inline-flex items-center gap-1"
        >
          {viewAllLabel}
          <ChevronRight size={13} strokeWidth={1.5} />
        </Link>
      ) : null}
    </div>
  )
}
