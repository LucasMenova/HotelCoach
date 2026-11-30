'use client'

/**
 * SmartLoader — só mostra o BellhopDash quando faz sentido:
 *   - Após `delayMs` (default 5000ms) — loadings rápidos não geram flash de jogo
 *   - Imediato se `navigator.onLine === false` — quebra de internet vê o jogo logo
 *   - Imediato se a internet cair durante a espera (offline event)
 *
 * Tem botão "Voltar ao sistema" + tecla ESC: usuário pode dispensar o
 * jogo se preferir tela limpa enquanto espera. Após dispensar, jogo NÃO
 * volta nesta tela de loading — só na próxima vez que houver loading > 5s.
 *
 * Antes do delay, deixa a aurora do fundo aparecer com o monograma
 * Möbius animado num ladrilho petróleo — entra com 360ms de atraso, então
 * loadings curtos passam despercebidos. Após o delay, fade-in suave do
 * BellhopDash (também sobre petróleo).
 */

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { BellhopDash } from './BellhopDash'
import { MobiusMark } from '@/components/brand/MobiusMark'

type Props = {
  caption?: string
  delayMs?: number
}

export function SmartLoader({ caption, delayMs = 5000 }: Props) {
  const [show, setShow] = useState(false)
  const [offline, setOffline] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    if (!navigator.onLine) {
      setOffline(true)
      setShow(true)
      return
    }
    const t = setTimeout(() => setShow(true), delayMs)
    const onOff = () => { setOffline(true); setShow(true) }
    window.addEventListener('offline', onOff)
    return () => {
      clearTimeout(t)
      window.removeEventListener('offline', onOff)
    }
  }, [delayMs])

  // ESC dispensa o jogo
  useEffect(() => {
    if (!show || dismissed) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.code === 'Escape') {
        setDismissed(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [show, dismissed])

  if (!show || dismissed) {
    // Tela limpa — loading curto (<5s), dispensado pelo user, ou apenas a
    // aurora enquanto espera. O monograma entra com atraso (CSS) pra não
    // piscar em loadings instantâneos.
    return (
      <div aria-hidden className="min-h-screen flex items-center justify-center px-6">
        <div className="mh-loader-in flex flex-col items-center gap-5">
          <span className="flex h-16 w-16 items-center justify-center rounded-[20px] bg-ink-700 shadow-glass-lg ring-1 ring-inset ring-bone-100/10">
            <MobiusMark size={34} color="#EDE4D3" animated />
          </span>
          <span className="relative h-[2px] w-16 overflow-hidden rounded-full bg-ink-700/10 dark:bg-bone-100/10">
            <span className="absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-clay-400 to-transparent animate-mh-shine" />
          </span>
          {dismissed && <span className="mono-label">Carregando…</span>}
        </div>
        <LoaderKeyframes />
      </div>
    )
  }

  const finalCaption = offline
    ? 'Sem internet · espaço, seta ou toque pra pular as malas'
    : caption ?? 'Carregando · espaço, seta ou toque pra pular as malas'

  return (
    <div className="mh-loader-in-fast relative min-h-screen flex flex-col items-center justify-center px-4">
      <LoaderKeyframes />

      <BellhopDash caption={finalCaption} />

      {/* Caixa explicativa + botão ESC */}
      <div
        role="region"
        aria-label="Sair do jogo"
        className="mt-2 flex max-w-[460px] flex-col items-center gap-3 text-center text-[12.5px] leading-relaxed text-ink-400"
      >
        <p className="m-0">
          O carregamento está mais lento que o normal. Aperte{' '}
          <kbd className="mx-0.5 inline-block rounded-md border border-bone-300 bg-bone-100 px-1.5 py-px font-mono text-[11px] text-ink-700">
            ESC
          </kbd>{' '}
          pra voltar ao sistema.
        </p>
        <button type="button" onClick={() => setDismissed(true)} className="cc-btn-secondary !px-4 !py-2 !text-[12.5px]">
          <X size={14} strokeWidth={1.5} />
          Voltar ao sistema
        </button>
      </div>
    </div>
  )
}

/** Keyframes locais (opacity only — nenhum transform residual). */
function LoaderKeyframes() {
  return (
    <style
      dangerouslySetInnerHTML={{
        __html: `
          @keyframes mh-loader-in { from { opacity: 0 } to { opacity: 1 } }
          .mh-loader-in { animation: mh-loader-in 420ms cubic-bezier(.2,.8,.2,1) 360ms both; }
          .mh-loader-in-fast { animation: mh-loader-in 280ms cubic-bezier(.2,.8,.2,1) both; }
          @media (prefers-reduced-motion: reduce) {
            .mh-loader-in, .mh-loader-in-fast { animation: none; }
          }
        `,
      }}
    />
  )
}

export default SmartLoader
