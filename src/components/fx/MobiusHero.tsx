'use client'

/**
 * MobiusHero — wrapper seguro da fita 3D.
 *   • Carrega Three.js sob demanda (next/dynamic, ssr:false).
 *   • Pausa o render fora da viewport (IntersectionObserver).
 *   • Cai para o monograma SVG animado quando: FX lite, reduced motion,
 *     sem WebGL, ou enquanto o bundle 3D carrega.
 */
import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'
import { useFx } from './FxProvider'
import { MobiusMark } from '@/components/brand/MobiusMark'
import { cn } from '@/lib/utils'

function Fallback({ dark }: { dark: boolean }) {
  return (
    <div className="relative flex h-full w-full items-center justify-center">
      <div
        aria-hidden
        className="absolute h-2/3 w-2/3 rounded-full blur-3xl"
        style={{
          background: dark
            ? 'radial-gradient(circle, rgba(31,92,94,0.55), rgba(217,98,28,0.18) 55%, transparent 70%)'
            : 'radial-gradient(circle, rgba(134,175,168,0.55), rgba(217,98,28,0.16) 55%, transparent 70%)',
        }}
      />
      <MobiusMark size={160} animated color={dark ? '#EDE4D3' : '#0E2A33'} className="relative animate-mh-float" />
    </div>
  )
}

const Ribbon = dynamic(() => import('./MobiusRibbon3D'), {
  ssr: false,
  loading: () => null,
})

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

export function MobiusHero({ dark = false, className }: { dark?: boolean; className?: string }) {
  const { mode } = useFx()
  const ref = useRef<HTMLDivElement>(null)
  const [can3D, setCan3D] = useState(false)
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    setCan3D(mode === 'full' && !reduced && hasWebGL())
  }, [mode])

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.05 })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <div ref={ref} className={cn('relative', className)} aria-hidden>
      {can3D ? (
        <div className="absolute inset-0">
          <Ribbon dark={dark} active={visible} className="!h-full !w-full" />
        </div>
      ) : (
        <Fallback dark={dark} />
      )}
    </div>
  )
}

export default MobiusHero
