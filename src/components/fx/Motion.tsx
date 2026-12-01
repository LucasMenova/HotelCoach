'use client'

/**
 * Primitivas de motion (Framer Motion) do Mobius Hotel.
 *
 * Regra: nada de transform/filter residual depois da animação — senão o
 * elemento vira containing block de modais `fixed` declarados dentro dele.
 * Por isso todo `animate` termina com transitionEnd { transform/filter: none }.
 */
import { motion, useInView, useMotionValue, useReducedMotion, useSpring, useTransform, type HTMLMotionProps } from 'framer-motion'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useFx } from './FxProvider'

const EASE = [0.2, 0.8, 0.2, 1] as const

/** Entrada de página/section: sobe, desfoca → nítido. */
export function Reveal({
  children,
  delay = 0,
  y = 16,
  className,
  ...rest
}: { children: ReactNode; delay?: number; y?: number; className?: string } & HTMLMotionProps<'div'>) {
  const { mode } = useFx()
  const reduced = useReducedMotion()
  if (mode === 'lite' || reduced) return <div className={className}>{children}</div>
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y, filter: 'blur(8px)' }}
      animate={{
        opacity: 1,
        y: 0,
        filter: 'blur(0px)',
        transitionEnd: { transform: 'none', filter: 'none' },
      }}
      transition={{ duration: 0.6, delay, ease: EASE }}
      {...rest}
    >
      {children}
    </motion.div>
  )
}

/** Número que conta até o valor quando entra na tela. */
export function CountUp({
  value,
  format = (n: number) => Math.round(n).toLocaleString('pt-BR'),
  className,
}: {
  value: number
  format?: (n: number) => string
  className?: string
}) {
  const { mode } = useFx()
  const reduced = useReducedMotion()
  const animate = mode !== 'lite' && !reduced
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true, margin: '-10% 0px' })
  const mv = useMotionValue(0)
  const spring = useSpring(mv, { stiffness: 70, damping: 18, mass: 0.8 })
  const display = useTransform(spring, (n) => format(n))
  const [text, setText] = useState(() => format(animate ? 0 : value))

  useEffect(() => {
    // Lite / movimento reduzido: mostra o valor final direto, sem contar.
    if (!animate) {
      setText(format(value))
      return
    }
    if (inView) mv.set(value)
  }, [animate, inView, value, mv, format])

  useEffect(() => display.on('change', (v) => setText(v)), [display])

  return (
    <span ref={ref} className={className}>
      {text}
    </span>
  )
}

/** Card que inclina levemente em 3D seguindo o cursor (só em FX full). */
export function TiltCard({
  children,
  className,
  max = 6,
}: {
  children: ReactNode
  className?: string
  max?: number
}) {
  const { mode } = useFx()
  const rx = useMotionValue(0)
  const ry = useMotionValue(0)
  const srx = useSpring(rx, { stiffness: 180, damping: 18 })
  const sry = useSpring(ry, { stiffness: 180, damping: 18 })

  if (mode === 'lite') return <div className={className}>{children}</div>

  return (
    <motion.div
      className={className}
      style={{ rotateX: srx, rotateY: sry, transformPerspective: 900 }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        const px = (e.clientX - r.left) / r.width - 0.5
        const py = (e.clientY - r.top) / r.height - 0.5
        ry.set(px * max * 2)
        rx.set(-py * max * 2)
      }}
      onPointerLeave={() => {
        rx.set(0)
        ry.set(0)
      }}
    >
      {children}
    </motion.div>
  )
}
