'use client'

/**
 * Transição entre páginas do app (Framer Motion). Remonta a cada navegação.
 * Termina sem transform/filter residual (transitionEnd) — os 55 modais
 * inline do app usam position:fixed e não podem ganhar containing block.
 */
import { motion } from 'framer-motion'
import { useFx } from '@/components/fx/FxProvider'

export default function AppTemplate({ children }: { children: React.ReactNode }) {
  const { mode } = useFx()
  if (mode === 'lite') return <>{children}</>
  return (
    <motion.div
      initial={{ opacity: 0, y: 12, filter: 'blur(6px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)', transitionEnd: { transform: 'none', filter: 'none' } }}
      transition={{ duration: 0.45, ease: [0.2, 0.8, 0.2, 1] }}
    >
      {children}
    </motion.div>
  )
}
