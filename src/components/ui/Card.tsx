// Mobius Hotel — Card primitive · Design System v3 "Liquid Glass".
// Três variantes, todas desenhadas em globals.css:
//   - default (vidro marfim, reflexo que segue o cursor) : a maioria das superfícies
//   - agora   (vidro verdigris + régua de marca à esquerda) : "em andamento", trabalho vivo
//   - quiet   (petróleo profundo, luz verdigris/ember)  : estado calmo, "nada requer você"
//
// Entrada automática (mhRise) e blur desligado quando o card contém um
// modal `fixed` já vêm do CSS — não aplique transform permanente aqui.
// Props mínimas: `padding` cobre 80% dos casos; o resto vai em className.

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
