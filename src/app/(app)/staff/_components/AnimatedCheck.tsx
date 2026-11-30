'use client'

/**
 * AnimatedCheck — check do app do staff (camareira/manutenção).
 * O traço se desenha (pathLength) e um anel verdigris expande uma vez.
 * Em FX lite / reduced motion: troca de estado instantânea, sem anel.
 *
 * Só transforma o próprio SVG/anel — nunca o container — então pode
 * ficar dentro de cards que renderizam modais.
 */
import { motion, useReducedMotion } from 'framer-motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn } from '@/lib/utils'

const EASE = [0.2, 0.8, 0.2, 1] as const

export function AnimatedCheck({
  checked,
  size = 24,
  variant = 'default',
  className,
}: {
  checked: boolean
  size?: number
  /** `inverse` = sobre fundo sólido verdigris (botão Concluir). */
  variant?: 'default' | 'inverse'
  className?: string
}) {
  const { mode } = useFx()
  const reduce = useReducedMotion()
  const rich = mode === 'full' && !reduce
  const inverse = variant === 'inverse'

  return (
    <span
      aria-hidden
      className={cn(
        'relative inline-flex items-center justify-center shrink-0 rounded-full border',
        'transition-[background-color,border-color,box-shadow] duration-mh-base ease-mh',
        inverse
          ? checked
            ? 'bg-marfim-50 border-marfim-50'
            : 'bg-white/10 border-white/50'
          : checked
            ? 'bg-sage-500 border-sage-500 shadow-[0_6px_16px_-6px_rgba(31,92,94,0.75)]'
            : 'bg-white/40 dark:bg-white/[0.05] border-ink-300/50 dark:border-white/20',
        className,
      )}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 24 24" width={Math.round(size * 0.62)} height={Math.round(size * 0.62)} fill="none">
        <motion.path
          d="M5 12.5l4.2 4.2L19 7"
          stroke="currentColor"
          strokeWidth={2.25}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={inverse ? 'text-sage-600' : 'text-marfim-50'}
          initial={false}
          animate={{ pathLength: checked ? 1 : 0, opacity: checked ? 1 : 0 }}
          transition={
            rich
              ? { pathLength: { duration: 0.38, ease: EASE, delay: checked ? 0.06 : 0 }, opacity: { duration: 0.12 } }
              : { duration: 0 }
          }
        />
      </svg>
      {rich && checked && (
        <motion.span
          className={cn('absolute inset-0 rounded-full border-2', inverse ? 'border-marfim-50' : 'border-sage-400')}
          initial={{ scale: 0.7, opacity: 0.55 }}
          animate={{ scale: 1.9, opacity: 0 }}
          transition={{ duration: 0.55, ease: EASE }}
        />
      )}
    </span>
  )
}
