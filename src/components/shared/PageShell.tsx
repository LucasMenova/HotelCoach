// PageShell — canvas único das páginas do Mobius Hotel.
// Sem fundo próprio: a aurora do body aparece por trás e o vidro das
// superfícies refrata ela. Nada de transform aqui (modais `fixed` inline
// dependem disso). Três larguras:
//
//   tier="wide"    — painéis, listas, relatórios        · 1440px · px-6 → px-16
//   tier="read"    — detalhe, formulários, staff agora  · 768px  · px-4 → px-8
//   tier="narrow"  — auth, landing, acesso negado       · 448px  · px-4
//
// Migrar uma página = envolver o conteúdo e apagar o boilerplate
// `<div className="px-... max-w-... mx-auto space-y-...">`.

import clsx from 'clsx'

export type PageTier = 'wide' | 'read' | 'narrow'

interface PageShellProps {
  tier?: PageTier
  /** Override space-y between direct children. Default varies by tier. */
  spacing?: 'sm' | 'md' | 'lg'
  /** Remove top padding (pages that start with a sticky bar) */
  flush?: boolean
  className?: string
  children: React.ReactNode
}

const TIER_CLASS: Record<PageTier, string> = {
  wide: 'px-6 md:px-10 lg:px-16 max-w-[1440px]',
  read: 'px-4 md:px-8 max-w-3xl',
  narrow: 'px-4 max-w-md',
}

const SPACING_CLASS = {
  sm: 'space-y-6',
  md: 'space-y-8',
  lg: 'space-y-10',
}

const DEFAULT_SPACING: Record<PageTier, keyof typeof SPACING_CLASS> = {
  wide: 'lg',
  read: 'md',
  narrow: 'sm',
}

export function PageShell({
  tier = 'wide',
  spacing,
  flush = false,
  className,
  children,
}: PageShellProps) {
  const spacingKey = spacing ?? DEFAULT_SPACING[tier]
  return (
    <div
      className={clsx(
        'relative mx-auto',
        TIER_CLASS[tier],
        !flush && 'py-8 md:py-10',
        SPACING_CLASS[spacingKey],
        className,
      )}
    >
      {children}
    </div>
  )
}
