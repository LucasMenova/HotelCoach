'use client'

// Aparência do admin — claro/escuro + efeitos (vidro completo / leve).
//
// O estado mora em <html>: classe `dark` e atributo `data-fx="full|lite"`,
// que o globals.css lê. O script inline em app/layout.tsx aplica ambos
// antes do primeiro paint (sem flash); aqui só alternamos e persistimos.
//
//   localStorage 'mh-admin-theme' = 'light' | 'dark'
//   localStorage 'mh-admin-fx'    = 'auto' | 'full' | 'lite'
//
// 'auto' escolhe lite em máquinas modestas (≤ 4 núcleos / ≤ 4 GB),
// Save-Data ou prefers-reduced-transparency — mesma regra do app principal.

import { useEffect, useState } from 'react'
import { Moon, Sparkles, Sun } from 'lucide-react'
import clsx from 'clsx'

export const THEME_KEY = 'mh-admin-theme'
export const FX_KEY = 'mh-admin-fx'

const GLASS_SELECTOR = '.glass, .glass-strong, .cc-card, .cc-card-agora, .glass-interactive'

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* storage bloqueado: vale só pra sessão */
  }
}

export function AppearanceToggle({ className }: { className?: string }) {
  const [dark, setDark] = useState(false)
  const [lite, setLite] = useState(false)

  useEffect(() => {
    const root = document.documentElement
    setDark(root.classList.contains('dark'))
    setLite(root.dataset.fx === 'lite')
  }, [])

  function toggleTheme() {
    const next = !dark
    document.documentElement.classList.toggle('dark', next)
    store(THEME_KEY, next ? 'dark' : 'light')
    setDark(next)
  }

  function toggleFx() {
    const next = !lite
    document.documentElement.dataset.fx = next ? 'lite' : 'full'
    store(FX_KEY, next ? 'lite' : 'full')
    setLite(next)
  }

  const btn =
    'inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full text-[11.5px] mh-nav-hover transition-colors duration-mh-fast ease-mh'

  return (
    <div className={clsx('flex items-center gap-1', className)}>
      <button
        type="button"
        onClick={toggleTheme}
        className={clsx(btn, 'text-ink-400 hover:text-ink-700')}
        aria-label={dark ? 'Usar tema claro' : 'Usar tema escuro'}
        title={dark ? 'Tema claro' : 'Tema escuro'}
      >
        {dark ? <Sun size={14} strokeWidth={1.5} /> : <Moon size={14} strokeWidth={1.5} />}
        {dark ? 'Claro' : 'Escuro'}
      </button>
      <button
        type="button"
        onClick={toggleFx}
        className={clsx(btn, lite ? 'text-ink-300 hover:text-ink-700' : 'text-clay-500 hover:text-clay-600')}
        aria-pressed={!lite}
        aria-label={lite ? 'Ativar efeitos completos' : 'Usar efeitos leves'}
        title={lite ? 'Efeitos leves' : 'Efeitos completos'}
      >
        <Sparkles size={14} strokeWidth={1.5} />
        {lite ? 'Leve' : 'Vidro'}
      </button>
    </div>
  )
}

// Reflexo especular: um listener, rAF-throttled, escreve --mx/--my só na
// superfície sob o cursor. Desligado em lite e em touch.
export function GlassPointer() {
  useEffect(() => {
    if (window.matchMedia?.('(pointer: coarse)').matches) return
    let frame = 0
    let last: PointerEvent | null = null
    const apply = () => {
      frame = 0
      const e = last
      if (!e || document.documentElement.dataset.fx === 'lite') return
      const target = (e.target as Element | null)?.closest?.(GLASS_SELECTOR) as HTMLElement | null
      if (!target) return
      const r = target.getBoundingClientRect()
      target.style.setProperty('--mx', `${e.clientX - r.left}px`)
      target.style.setProperty('--my', `${e.clientY - r.top}px`)
    }
    const onMove = (e: PointerEvent) => {
      last = e
      if (!frame) frame = requestAnimationFrame(apply)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])
  return null
}
