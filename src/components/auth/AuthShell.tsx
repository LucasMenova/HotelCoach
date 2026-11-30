'use client'

/**
 * AuthShell — moldura das telas de acesso secundárias (recuperar senha,
 * redefinir senha, acesso restrito). Mesmo desenho do /login:
 *   • painel imersivo petróleo com a fita de Möbius 3D (MobiusHero dark)
 *   • coluna de vidro à direita com o conteúdo da tela
 *
 * No celular o painel encolhe para uma faixa com o logo e a fita; o texto
 * editorial do painel só aparece a partir de `sm`.
 */
import type { ReactNode } from 'react'
import { Logo } from '@/components/brand/Logo'
import { MobiusHero } from '@/components/fx/MobiusHero'
import { MobiusMark } from '@/components/brand/MobiusMark'
import { Reveal } from '@/components/fx/Motion'

export function AuthShell({
  panelKicker = 'Uma fita · uma superfície',
  panelTitle,
  panelLede,
  children,
}: {
  panelKicker?: string
  panelTitle: ReactNode
  panelLede?: string
  children: ReactNode
}) {
  return (
    <div className="min-h-screen grid lg:grid-cols-[1.15fr_1fr]">
      <section className="relative overflow-hidden mob-canvas !min-h-[30vh] lg:!min-h-screen flex flex-col justify-between p-6 sm:p-8 lg:p-14">
        <div className="relative z-10 flex items-center justify-between gap-4">
          <Logo variant="primary" theme="ink" size={30} animated />
          <span className="mob-kicker hidden sm:inline">Sistema operacional · hotel boutique</span>
        </div>

        <MobiusHero
          dark
          className="absolute inset-0 top-[18%] sm:top-0 lg:left-[8%] lg:right-[-12%] lg:top-[6%] lg:bottom-[14%]"
        />

        <div className="relative z-10 max-w-xl hidden sm:block">
          <Reveal delay={0.15}>
            <p className="mob-kicker mb-4">{panelKicker}</p>
            <p className="font-display text-[38px] leading-[1.03] lg:text-[56px] tracking-[-0.03em] text-bone-100">
              {panelTitle}
            </p>
            {panelLede && (
              <p className="mt-5 max-w-md text-[15px] leading-relaxed text-mob-marfim-muted">{panelLede}</p>
            )}
          </Reveal>
        </div>
      </section>

      <section className="relative flex flex-col items-center justify-center px-5 py-12 lg:px-12">
        <Reveal className="w-full max-w-md">{children}</Reveal>
      </section>
    </div>
  )
}

/** Estado de espera das telas de acesso: monograma animado sobre petróleo. */
export function AuthPending({ caption }: { caption: string }) {
  return (
    <div role="status" className="min-h-screen flex flex-col items-center justify-center gap-5 px-6">
      <span className="flex h-16 w-16 items-center justify-center rounded-[20px] bg-ink-700 shadow-glass-lg ring-1 ring-inset ring-bone-100/10">
        <MobiusMark size={34} color="#EDE4D3" animated />
      </span>
      <span className="relative h-[2px] w-16 overflow-hidden rounded-full bg-ink-700/10 dark:bg-bone-100/10">
        <span className="absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-clay-400 to-transparent animate-mh-shine" />
      </span>
      <span className="mono-label">{caption}</span>
    </div>
  )
}

export default AuthShell
