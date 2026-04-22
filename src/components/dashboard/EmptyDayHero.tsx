// EmptyDayHero — the "nothing needs you" variant of the owner home.
//
// Shown when: zero pending approvals AND every semaphore area is green.
// Target session time: <15 seconds. The morador opens the app, sees
// there's nothing, closes. That's the design.
//
// Three text links at the bottom (Agenda / Financeiro / Cartas) for
// when the calm morador still wants to peek at something out of
// curiosity — they don't feel like "navigation", they feel like
// options offered, in line with brand voice.

import Link from 'next/link'
import { StatusDot } from './StatusDot'
import { useTheme } from '@/contexts/ThemeContext'

interface Props {
  firstName: string
  managerName?: string
}

export function EmptyDayHero({ firstName, managerName }: Props) {
  const { t } = useTheme()
  const hour = new Date().getHours()
  const greeting =
    hour < 12 ? t('greeting.morning') : hour < 18 ? t('greeting.afternoon') : t('greeting.evening')

  const subtitle = managerName
    ? t('owner.empty.subtitle').replace('{manager}', managerName)
    : t('owner.empty.subtitleNoManager')

  return (
    <section className="max-w-xl mx-auto text-center py-12 md:py-20 space-y-8">
      <div>
        <p className="cc-kicker mb-4">
          {greeting}, {firstName}
        </p>
        <h1 className="font-display italic text-ink-700 text-cc-display-md md:text-cc-display-lg leading-[1.05] tracking-[-0.015em]">
          {t('owner.empty.title')}
        </h1>
      </div>

      <div className="flex items-center justify-center gap-2.5 text-[14px] text-cc-text-muted">
        <StatusDot tone="ready" aria-label="ready" />
        <span>{subtitle}</span>
      </div>

      <nav className="flex items-center justify-center gap-6 text-[13.5px] pt-4">
        <Link href="/owner/schedule" className="text-ink-500 underline decoration-bone-300 underline-offset-4 hover:decoration-ink-500 transition-colors">
          {t('owner.section.today')}
        </Link>
        <Link href="/owner/financial" className="text-ink-500 underline decoration-bone-300 underline-offset-4 hover:decoration-ink-500 transition-colors">
          {t('owner.section.financial')}
        </Link>
        <Link href="/owner/cards" className="text-ink-500 underline decoration-bone-300 underline-offset-4 hover:decoration-ink-500 transition-colors">
          {t('nav.cards')}
        </Link>
      </nav>
    </section>
  )
}
