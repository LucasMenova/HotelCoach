'use client'

// HeroGreeting — brand book §1/§4.
// Editorial hero at the top of Owner Home and Staff Agora. A kicker
// with the date, the Fraunces display title ("Bom dia, Clara."), and
// an optional italic accent in clay.
//
// Voice rules (brand book §1 "Dizemos"):
//   - Primeiro nome sempre
//   - Italic clay para a palavra que carrega a personalidade
//     ("pronta", "agora", "silêncio")
//   - Sem exclamação, sem emoji
//
// Sizes scale through breakpoints so mobile stays readable:
//   - 'sm' (staff, mobile-first)  mobile: cc-display-sm · md: cc-display-md
//   - 'md' (owner, desktop)       mobile: cc-display-md · md: cc-display-md · lg: cc-display-lg
//
// Kicker auto-renders from `date` via useLocalizedFormatters.

import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import clsx from 'clsx'

type Size = 'sm' | 'md'

interface HeroGreetingProps {
  greeting: string        // e.g. "Bom dia"
  firstName: string       // e.g. "Clara"
  /** Optional italic-clay accent shown inline after name, e.g. "." or " em ordem." */
  accent?: string
  /** Optional subtitle under the hero (one line, max ~60 chars) */
  subtitle?: string
  /** Date for the kicker; defaults to now */
  date?: Date
  /** 'md' default (owner) · 'sm' for mobile/staff */
  size?: Size
  /** Center-align on mobile (staff uses this); default left */
  centered?: boolean
  className?: string
}

export function HeroGreeting({
  greeting,
  firstName,
  accent,
  subtitle,
  date,
  size = 'md',
  centered = false,
  className,
}: HeroGreetingProps) {
  const { toLocaleDate } = useLocalizedFormatters()
  const d = date ?? new Date()
  const kicker = toLocaleDate(d, { weekday: 'long', day: 'numeric', month: 'long' })

  const titleClass =
    size === 'sm'
      ? 'text-cc-display-sm md:text-cc-display-md'
      : 'text-cc-display-md md:text-cc-display-md lg:text-cc-display-lg'

  return (
    <div className={clsx(centered && 'text-center', className)}>
      <p className="cc-kicker mb-3 normal-case tracking-[0.22em]">{kicker}</p>
      <h1
        className={clsx(
          'font-display text-ink-700 leading-[0.98] tracking-[-0.02em]',
          titleClass,
        )}
      >
        {greeting}, {firstName}
        {accent ? (
          <em className="text-clay-400 not-italic font-medium">{accent}</em>
        ) : (
          '.'
        )}
      </h1>
      {subtitle ? (
        <p className="text-[14px] text-cc-text-muted mt-4 leading-relaxed max-w-xl">
          {subtitle}
        </p>
      ) : null}
    </div>
  )
}
