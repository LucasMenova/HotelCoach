// Casa Coach v2 — Badge primitive.
// Brand book §7. Five variants (see badges section):
//   - alert     · "3"              : requires action (clay, white text)
//   - attention · "em andamento"   : in progress (clay-300)
//   - passive   · "pronto" + dot   : status OK (sage-50, sage-600 text)
//   - meta      · "há 2h"          : timestamps/author (bone bg, ink-400)
//   - role      · "Principal"      : scope/role labels (ink-700 bg)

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
        <span className="w-1.5 h-1.5 rounded-full bg-sage-500" aria-hidden />
      ) : null}
      {children}
    </span>
  )
}
