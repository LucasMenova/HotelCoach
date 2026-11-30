// SectionTitle — H2 das seções dentro de uma página · Mobius Hotel v3.
// Display Fraunces menor que o PageTitle, meta em mono à direita do
// título e link "Ver tudo" em verdigris com seta que desliza no hover.
//
//   mobile → 20px · md → 24px · lg → 28px (mh-display-m)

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
      <h2 className="font-display text-ink-700 leading-tight tracking-[-0.02em] text-[20px] md:text-[24px] lg:text-mh-display-m">
        {title}
        {accent ? (
          <em className="text-clay-400 not-italic ml-1.5">{accent}</em>
        ) : null}
      </h2>
      {meta ? <span className="mono-label">{meta}</span> : null}
      {viewAllHref ? (
        <Link
          href={viewAllHref}
          className="group ml-auto text-[13px] text-sage-600 hover:text-sage-500 transition-colors duration-mh-fast ease-mh inline-flex items-center gap-1"
        >
          {viewAllLabel}
          <ChevronRight size={13} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
        </Link>
      ) : null}
    </div>
  )
}
