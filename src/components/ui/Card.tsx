// Casa Coach v2 — Card primitive.
// Brand book §7. Three variants:
//   - default (white on bone, sage CTA)      : most surfaces
//   - agora   (sage gradient + left rule)    : "em andamento", live work
//   - quiet   (ink-700 bg, clay accent)      : empty state / "nada requer você"
//
// Props intentionally minimal — higher-level layouts should compose
// their own headers/footers inside <Card>. A `padding` prop covers 80%
// of sizing needs; override with className for the rest.

import { cn } from '@/lib/utils'

export type CardVariant = 'default' | 'agora' | 'quiet'

type CardProps = React.HTMLAttributes<HTMLDivElement> & {
  variant?: CardVariant
  padding?: 'none' | 'sm' | 'md' | 'lg'
}

const VARIANT_CLASS: Record<CardVariant, string> = {
  default: 'cc-card',
  agora: 'cc-card-agora',
  quiet: 'cc-card-quiet',
}

const PADDING_CLASS: Record<NonNullable<CardProps['padding']>, string> = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-8',
}

export function Card({
  variant = 'default',
  padding = 'md',
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div className={cn(VARIANT_CLASS[variant], PADDING_CLASS[padding], className)} {...rest}>
      {children}
    </div>
  )
}
