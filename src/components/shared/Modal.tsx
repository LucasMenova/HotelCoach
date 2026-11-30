'use client'

/**
 * Modal — Mobius Hotel · Design System v3 "Liquid Glass".
 *
 * Scrim petróleo desfocado + painel `glass-strong` (folha inferior no
 * mobile, cartão central no desktop). Entrada/saída com Framer Motion
 * (AnimatePresence). O painel termina sem transform/filter residual
 * (transitionEnd) para não virar containing block de algo `fixed` dentro
 * dele. Em FX lite ou reduced motion: só opacidade.
 *
 * API inalterada: open · onClose · title · children · footer · size.
 * Renderiza em portal no <body>, Esc fecha, clique no scrim fecha,
 * trava o scroll do body enquanto aberto.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useFx } from '@/components/fx/FxProvider'

interface ModalProps {
  open: boolean
  onClose: () => void
  title?: string
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg'
}

const EASE = [0.2, 0.8, 0.2, 1] as const

export function Modal({ open, onClose, title, children, footer, size = 'md' }: ModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const { mode } = useFx()
  const reduced = useReducedMotion()
  const animated = mode !== 'lite' && !reduced
  // Portal só depois de montar: evita divergência de hidratação (SSR = null).
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = originalOverflow
    }
  }, [open, onClose])

  if (!mounted || typeof document === 'undefined') return null

  const widthClass = size === 'sm' ? 'md:max-w-sm' : size === 'lg' ? 'md:max-w-2xl' : 'md:max-w-lg'

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="mh-modal"
          ref={overlayRef}
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-ink-900/55"
          onClick={e => { if (e.target === overlayRef.current) onClose() }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: animated ? 0.22 : 0.12, ease: EASE }}
        >
          <motion.div
            className={cn(
              'glass-strong liquid-edge w-full overflow-hidden flex flex-col',
              'rounded-t-[28px] md:rounded-[28px] md:mx-4',
              'max-h-[90vh] md:max-h-[85vh]',
              widthClass,
            )}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            initial={animated ? { opacity: 0, y: 28, scale: 0.97, filter: 'blur(6px)' } : { opacity: 0 }}
            animate={
              animated
                ? {
                    opacity: 1,
                    y: 0,
                    scale: 1,
                    filter: 'blur(0px)',
                    transitionEnd: { transform: 'none', filter: 'none' },
                  }
                : { opacity: 1 }
            }
            exit={animated ? { opacity: 0, y: 16, scale: 0.98, filter: 'blur(4px)' } : { opacity: 0 }}
            transition={animated ? { type: 'spring', stiffness: 380, damping: 32, mass: 0.9 } : { duration: 0.12 }}
          >
            {/* Alça da folha (mobile) */}
            <span aria-hidden className="md:hidden mx-auto mt-2.5 h-1 w-10 rounded-full bg-ink-700/15 dark:bg-bone-100/20" />

            {title && (
              <div className="flex items-center justify-between gap-3 px-6 pt-5 pb-4 border-b border-bone-100">
                <h2 id={titleId} className="font-display text-[22px] leading-tight tracking-[-0.015em] text-ink-700 min-w-0">
                  {title}
                </h2>
                <button
                  type="button"
                  onClick={onClose}
                  className="shrink-0 inline-flex h-9 w-9 items-center justify-center rounded-full text-ink-400 transition duration-mh-fast ease-mh hover:text-ink-700 hover:bg-[var(--glass-tint)] active:scale-[0.94]"
                  aria-label="Fechar"
                >
                  <X size={18} strokeWidth={1.5} />
                </button>
              </div>
            )}
            <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
            {footer && (
              <div className="px-6 py-4 border-t border-bone-100 bg-[var(--glass-tint)] safe-area-inset-bottom">{footer}</div>
            )}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  )
}
