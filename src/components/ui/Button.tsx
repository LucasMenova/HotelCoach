// Casa Coach v2 — Button primitive.
// Brand book §7. Four variants:
//   - primary   (sage)  : the single main action per surface
//   - secondary (bone)  : reversible action
//   - ghost     (ink)   : utility / escape hatch
//   - attention (clay)  : approve/confirm with value ("Aprovar · R$ 8.420")
//
// Sizes: sm | md (default) | lg. All variants share the same padding
// at a given size; color is the only differentiator.
//
// This wraps the `cc-btn-*` component classes defined in globals.css so
// we get a React-friendly API without duplicating styles.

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
