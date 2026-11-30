// Mobius Hotel — Button primitive · Design System v3 "Liquid Glass".
// Uma ação primária por tela.
//   - primary   (ember líquido)      : CTA — aprovar, confirmar, criar.
//                                      Brilho varre no hover, press scale(.97).
//   - secondary (pílula de vidro)    : ação reversível ou alternativa
//   - ghost     (transparente)       : utilitário, nunca destrutivo
//   - attention (brick)              : destrutivo/crítico (cancelar, no-show)
//
// Sizes: sm | md (default) | lg — variam padding/font-size apenas.
// Forma: pílula (--radius-control, 999px) em todas.
//
// Wrapper sobre as classes `cc-btn-*` de globals.css; o visual mora lá,
// este arquivo só expõe a API React.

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
