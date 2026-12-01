'use client'

/**
 * Mobius Drive — moldura do módulo de mobilidade dentro do Mobius Hotel.
 *
 * O produto inteiro agora é Mobius Hotel (aurora clara + vidro). O Drive
 * mantém a identidade escura petróleo como VARIAÇÃO do módulo: um palco
 * `mob-canvas` arredondado, com cards `mob-card` em vidro escuro, mesma
 * tipografia do sistema (Fraunces títulos · Inter UI · JetBrains dados).
 *
 * Regras:
 *   • `mob-canvas` tem `isolation: isolate` — modais `fixed` NÃO podem ser
 *     renderizados dentro do <DriveShell>, senão ficam presos no stacking
 *     context do palco (abaixo do header/sidebar). Renderize-os como
 *     irmãos do shell, na raiz da página.
 *   • Nada de transform permanente no palco.
 */
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion, useReducedMotion } from 'framer-motion'
import { useFx } from '@/components/fx/FxProvider'
import { LayoutGrid, Users, Sparkles, Wallet } from 'lucide-react'
import type { ReactNode } from 'react'
import MobiusLogo from '@/components/brand/MobiusLogo'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'

export const MOB_MODAL_SCRIM =
  'fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4'
export const MOB_MODAL_PANEL =
  'mob-card !bg-ink-800/95 !rounded-t-[28px] md:!rounded-[28px] w-full p-6 max-h-[92vh] overflow-y-auto animate-scale-in'

export function DriveShell({
  kicker,
  title = 'Mobius Drive',
  subtitle,
  actions,
  children,
}: {
  kicker: string
  title?: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-8 lg:px-10 py-6 md:py-8">
      <section className="mob-canvas !min-h-0 !font-sans rounded-[28px] border border-mob-marfim/10 shadow-glass-lg overflow-hidden">
        {/* Luz verdigris no canto — o vidro escuro precisa de algo pra refratar */}
        <div
          aria-hidden
          className="pointer-events-none absolute -right-32 -top-40 h-[420px] w-[420px] rounded-full opacity-70 blur-3xl"
          style={{ background: 'radial-gradient(circle, rgba(31,92,94,0.55), rgba(31,92,94,0) 70%)' }}
        />
        <div className="relative px-5 md:px-10 lg:px-12 py-7 md:py-10 space-y-8">
          <header className="flex items-end justify-between flex-wrap gap-5 pb-6 border-b border-mob-marfim/10">
            <div className="flex items-center gap-4 min-w-0">
              <MobiusLogo variant="monogram" theme="petroleo" size={44} animated />
              <div className="border-l border-mob-marfim/10 pl-4 min-w-0">
                <div className="mob-kicker mb-1.5">{kicker}</div>
                <h1 className="font-display text-mob-marfim text-[30px] md:text-[40px] leading-none tracking-[-0.025em]">
                  {title}
                </h1>
                {subtitle ? <p className="text-sm text-mob-marfim-muted mt-2.5">{subtitle}</p> : null}
              </div>
            </div>
            {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
          </header>
          <DriveNav />
          {children}
        </div>
      </section>
    </div>
  )
}

function DriveNav() {
  const pathname = usePathname() ?? ''
  const { tt } = useTheme()
  const items = [
    { href: '/manager/mobius', label: tt('mobius.hub', 'Painel'), icon: <LayoutGrid size={14} strokeWidth={1.5} /> },
    { href: '/manager/mobius/drivers', label: tt('mobius.drivers', 'Motoristas'), icon: <Users size={14} strokeWidth={1.5} /> },
    { href: '/manager/mobius/tours', label: tt('mobius.tours', 'Passeios'), icon: <Sparkles size={14} strokeWidth={1.5} /> },
    { href: '/manager/mobius/pricing', label: tt('mobius.pricing', 'Tarifário'), icon: <Wallet size={14} strokeWidth={1.5} /> },
  ]
  return (
    <nav aria-label="Mobius Drive" className="-mt-2">
      <div className="inline-flex max-w-full gap-1 overflow-x-auto rounded-full border border-mob-marfim/10 bg-mob-marfim/[0.04] p-1">
        {items.map((it) => {
          const active = it.href === '/manager/mobius' ? pathname === it.href : pathname.startsWith(it.href)
          return (
            <Link
              key={it.href}
              href={it.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-[13px] transition-colors duration-mh-fast ease-mh',
                active ? 'text-mob-marfim' : 'text-mob-marfim-soft hover:text-mob-marfim',
              )}
            >
              {active && (
                <ActivePill layoutId="mobius-drive-nav" className="border border-mob-marfim/15 bg-mob-marfim/[0.09] shadow-[inset_0_1px_0_rgba(237,228,211,0.12)]" />
              )}
              <span className="relative inline-flex items-center gap-1.5">
                {it.icon}
                {it.label}
              </span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

/** Vazio no palco escuro — EmptyState padrão usa tinta petróleo e some aqui. */
export function DriveEmpty({ title, meta, action }: { title: string; meta?: string; action?: ReactNode }) {
  return (
    <div className="mob-card flex flex-col items-center justify-center px-6 py-14 text-center animate-fade-in">
      <div className="relative mb-5 flex h-16 w-16 items-center justify-center">
        <span
          aria-hidden
          className="absolute inset-[-14px] rounded-full opacity-80 blur-2xl"
          style={{ background: 'radial-gradient(circle, rgba(31,92,94,0.5), transparent 70%)' }}
        />
        <span className="relative flex h-16 w-16 items-center justify-center rounded-full border border-mob-marfim/10 bg-mob-marfim/[0.04]">
          <MobiusLogo variant="monogram" theme="petroleo" size={28} animated />
        </span>
      </div>
      <p className="font-display text-[24px] md:text-[28px] leading-tight text-mob-marfim max-w-md">{title}</p>
      {meta ? <p className="mob-kicker mt-3">{meta}</p> : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  )
}

/** Esqueleto escuro (o skeleton-shimmer padrão é marfim). */
export function DriveSkeleton({ rows = 3, kpis = 4 }: { rows?: number; kpis?: number }) {
  return (
    <div className="space-y-4" aria-busy="true">
      {kpis > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: kpis }).map((_, i) => (
            <div key={i} className="h-28 rounded-[20px] bg-mob-marfim/[0.05] animate-pulse-gentle" />
          ))}
        </div>
      )}
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-20 rounded-[20px] bg-mob-marfim/[0.05] animate-pulse-gentle" />
      ))}
      <p className="mob-kicker text-center pt-1">Carregando…</p>
    </div>
  )
}

/** Pílula ativa que desliza entre abas (sem animação em FX lite / reduced motion). */
function ActivePill({ layoutId, className }: { layoutId: string; className: string }) {
  const { mode } = useFx()
  const reduce = useReducedMotion()
  return (
    <motion.span
      layoutId={layoutId}
      className={`absolute inset-0 rounded-full ${className}`}
      transition={mode === 'lite' || reduce ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
    />
  )
}
