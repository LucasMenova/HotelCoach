'use client'

/**
 * FxProvider — decide entre efeitos "full" (liquid glass + motion) e
 * "lite" (mesmo visual, sem blur/animação de fundo) e expõe o reflexo
 * especular que segue o cursor nas superfícies de vidro.
 *
 * Preferência: localStorage 'mh-fx' = 'auto' | 'full' | 'lite'.
 * 'auto' (default) escolhe lite em máquinas modestas (≤ 4 núcleos ou
 * ≤ 4 GB), com prefers-reduced-transparency ou Save-Data.
 *
 * Grava em <html data-fx="full|lite">, que o globals.css lê.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

export type FxPreference = 'auto' | 'full' | 'lite'
export type FxMode = 'full' | 'lite'

const STORAGE_KEY = 'mh-fx'
const GLASS_SELECTOR =
  '.glass, .glass-strong, .card-luxury, .card-glass, .cc-card, .cc-card-agora, .glass-interactive'

type Ctx = {
  preference: FxPreference
  mode: FxMode
  setPreference: (p: FxPreference) => void
}

const FxContext = createContext<Ctx>({ preference: 'auto', mode: 'full', setPreference: () => {} })

function detectWeakDevice(): boolean {
  if (typeof window === 'undefined') return false
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }
  const cores = nav.hardwareConcurrency ?? 8
  const memory = nav.deviceMemory ?? 8
  const saveData = nav.connection?.saveData === true
  const reducedTransparency = window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches ?? false
  return cores <= 4 || memory <= 4 || saveData || reducedTransparency
}

function readPreference(): FxPreference {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === 'full' || v === 'lite' || v === 'auto') return v
  } catch {
    /* storage bloqueado: segue auto */
  }
  return 'auto'
}

export function FxProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<FxPreference>('auto')
  const [mode, setMode] = useState<FxMode>('full')

  useEffect(() => {
    setPreferenceState(readPreference())
  }, [])

  useEffect(() => {
    const resolved: FxMode = preference === 'auto' ? (detectWeakDevice() ? 'lite' : 'full') : preference
    setMode(resolved)
    document.documentElement.dataset.fx = resolved
  }, [preference])

  const setPreference = useCallback((p: FxPreference) => {
    setPreferenceState(p)
    try {
      localStorage.setItem(STORAGE_KEY, p)
    } catch {
      /* ignore */
    }
  }, [])

  // Reflexo especular: um único listener, rAF-throttled, escreve --mx/--my
  // só na superfície sob o cursor. Desligado em lite e em touch.
  useEffect(() => {
    if (mode !== 'full') return
    if (window.matchMedia?.('(pointer: coarse)').matches) return
    let frame = 0
    let last: PointerEvent | null = null
    const apply = () => {
      frame = 0
      const e = last
      if (!e) return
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
  }, [mode])

  return <FxContext.Provider value={{ preference, mode, setPreference }}>{children}</FxContext.Provider>
}

export const useFx = () => useContext(FxContext)
