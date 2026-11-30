'use client'

// HeroGreeting — Mobius Hotel · Design System v3.
// Hero editorial do topo (Owner Home, Staff Agora): kicker mono com a
// data, título display em Fraunces ("Bom dia, Clara.") e um acento
// opcional em ember. Entra com <Reveal> (sobe + desfoca → nítido).
//
// Voz:
//   - Primeiro nome sempre
//   - Acento ember na palavra que carrega a personalidade
//     ("pronta", "agora", "silêncio")
//   - Sem exclamação, sem emoji
//
// Tamanhos (escala mh-*):
//   - 'sm' (staff, mobile-first)  30px → 44px (md)
//   - 'md' (owner, desktop)       36px → 44px (md) → 64px (lg)
//
// Kicker sai de `date` via useLocalizedFormatters.

import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import clsx from 'clsx'
import { Reveal } from '@/components/fx/Motion'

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
      ? 'text-[30px] md:text-mh-display-l'
      : 'text-[36px] md:text-mh-display-l lg:text-mh-display-xl'

  return (
    <Reveal className={clsx(centered && 'text-center', className)}>
      <p className="kicker mb-3">{kicker}</p>
      <h1
        className={clsx(
          'font-display text-ink-700 leading-[0.98] tracking-[-0.03em]',
          titleClass,
        )}
      >
        {greeting}, {firstName}
        {accent ? (
          <em className="text-clay-400 not-italic">{accent}</em>
        ) : (
          '.'
        )}
      </h1>
      {subtitle ? (
        <p
          className={clsx(
            'text-mh-body text-ink-400 mt-4 leading-relaxed max-w-xl',
            centered && 'mx-auto',
          )}
        >
          {subtitle}
        </p>
      ) : null}
    </Reveal>
  )
}
