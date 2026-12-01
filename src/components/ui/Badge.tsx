// Mobius Hotel — Badge primitive · Design System v3 "Liquid Glass".
// Pílulas compactas (classes cc-badge-* em globals.css):
//   - alert     · "3"             : exige ação (brick, texto claro)
//   - attention · "em andamento"  : em curso (ember, texto claro)
//   - passive   · "pronto" + ponto: status OK (tinta verdigris)
//   - meta      · "há 2h"         : horário/autor (vidro, ink-400)
//   - role      · "Principal"     : escopo/papel (petróleo sólido)

import { cn } from '@/lib/utils'

export type BadgeVariant = 'alert' | 'attention' | 'passive' | 'meta' | 'role'

type BadgeProps = React.HTMLAttributes<HTMLSpanElement> & {
  variant?: BadgeVariant
  /** If true, prepends a small colored dot (passive only) */
  withDot?: boolean
}

const VARIANT_CLASS: Record<BadgeVariant, string> = {
  alert: 'cc-badge-alert',
  attention: 'cc-badge-attention',
  passive: 'cc-badge-passive',
  meta: 'cc-badge-meta',
  role: 'cc-badge-role',
}

export function Badge({
  variant = 'meta',
  withDot = false,
  className,
  children,
  ...rest
}: BadgeProps) {
  return (
    <span className={cn(VARIANT_CLASS[variant], className)} {...rest}>
      {withDot && variant === 'passive' ? (
        <span className="status-dot-green w-1.5 h-1.5 rounded-full" aria-hidden />
      ) : null}
      {children}
    </span>
  )
}
