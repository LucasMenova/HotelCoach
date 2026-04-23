// DOMUS — Button primitive.
// Brand Book §7.1. Uma ação única por tela.
//   - primary   (clay-400)        : CTA principal — aprovar, confirmar, criar
//   - secondary (bone + rule)     : ação reversível ou alternativa
//   - ghost     (transparent)     : utilitário, nunca destrutivo
//   - attention (alert-critical)  : destrutivo/crítico (cancelar, no-show)
//
// Sizes: sm | md (default) | lg. Variam padding/font-size apenas.
// Radius: pill (999px) em todos — §9.2 --radius-control.
//
// Wrapper sobre as classes `cc-btn-*` de globals.css; mudanças visuais
// são todas feitas lá, este arquivo só expõe a API React.

import { forwardRef } from 'react'
import { cn } from '@/lib/utils'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'attention'
export type ButtonSize = 'sm' | 'md' | 'lg'

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  /** Render an `<a>` styled as a button — pass the href directly. */
  asChild?: never
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'cc-btn-primary',
  secondary: 'cc-btn-secondary',
  ghost: 'cc-btn-ghost',
  attention: 'cc-btn-attention',
}

const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: '!px-3 !py-1.5 !text-[12.5px]',
  md: '', // default padding from cc-btn-*
  lg: '!px-6 !py-3.5 !text-[15px]',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', className, children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cn(VARIANT_CLASS[variant], SIZE_CLASS[size], className)}
      {...rest}
    >
      {children}
    </button>
  )
})
