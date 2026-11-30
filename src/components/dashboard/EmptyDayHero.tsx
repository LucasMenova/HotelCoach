// EmptyDayHero — a variante "nada requer você" da home do dono.
//
// Aparece quando: zero aprovações pendentes E todas as áreas verdes.
// Sessão alvo: < 15 segundos. O dono abre, vê que não há nada, fecha.
// Esse é o desenho.
//
// Monograma Möbius desenhado na entrada, frase editorial em Fraunces e
// dois links de texto (Agenda / Financeiro) — opções oferecidas, não
// navegação.

import Link from 'next/link'
import { StatusDot } from './StatusDot'
import { useTheme } from '@/contexts/ThemeContext'
import { MobiusMark } from '@/components/brand/MobiusMark'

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
    <section className="max-w-xl mx-auto text-center py-12 md:py-20 space-y-8 animate-slide-up">
      <div className="flex flex-col items-center">
        <MobiusMark size={44} animated title="" className="text-ink-500 mb-6" />
        <p className="kicker mb-4">
          {greeting}, {firstName}
        </p>
        <h1 className="font-display text-ink-700 text-[36px] md:text-mh-display-l lg:text-mh-display-xl leading-[1.02] tracking-[-0.03em]">
          {t('owner.empty.title')}
        </h1>
      </div>

      <div className="inline-flex items-center justify-center gap-2.5 text-[14px] text-ink-400 glass-subtle !rounded-full px-4 py-2">
        <StatusDot tone="ready" aria-label="ready" />
        <span>{subtitle}</span>
      </div>

      <nav className="flex items-center justify-center gap-6 text-[13.5px] pt-2">
        <Link href="/owner/schedule" className="text-ink-500 underline decoration-bone-300 underline-offset-4 hover:text-ink-700 hover:decoration-clay-400 transition-colors duration-mh-fast ease-mh">
          {t('owner.section.today')}
        </Link>
        <Link href="/owner/financial" className="text-ink-500 underline decoration-bone-300 underline-offset-4 hover:text-ink-700 hover:decoration-clay-400 transition-colors duration-mh-fast ease-mh">
          {t('owner.section.financial')}
        </Link>
      </nav>
    </section>
  )
}
