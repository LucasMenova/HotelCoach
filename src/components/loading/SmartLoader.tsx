'use client'

/**
 * SmartLoader — só mostra o BellhopDash quando faz sentido:
 *   - Após `delayMs` (default 1000ms) — loadings rápidos não geram flash de jogo
 *   - Imediato se `navigator.onLine === false` — quebra de internet vê o jogo logo
 *   - Imediato se a internet cair durante a espera (offline event)
 *
 * Antes do delay, retorna fundo bone-50 vazio (não há nada pra mostrar e
 * loadings curtos passam despercebidos — UX limpa). Após delay, fade-in
 * suave do BellhopDash.
 *
 * Use isto em qualquer estado de loading onde o jogo poderia ser intrusivo
 * em transições rápidas mas útil em travas reais.
 */

import { useEffect, useState } from 'react'
import { BellhopDash } from './BellhopDash'

type Props = {
  caption?: string
  delayMs?: number
}

export function SmartLoader({ caption, delayMs = 1000 }: Props) {
  const [show, setShow] = useState(false)
  const [offline, setOffline] = useState(false)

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

  if (!show) {
    // Retorna fundo bone neutro — loading curto (<1s) passa despercebido.
    return <div aria-hidden style={{ minHeight: '100vh', background: '#FBF9F5' }} />
  }

  const finalCaption = offline
    ? 'Sem internet · espaço, seta ou toque pra pular as malas'
    : caption

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#FBF9F5',
        padding: '0 16px',
        animation: 'domus-loader-in 240ms cubic-bezier(.2,.7,.2,1) both',
      }}
    >
      <style
        dangerouslySetInnerHTML={{
          __html: `@keyframes domus-loader-in { from { opacity: 0 } to { opacity: 1 } }`,
        }}
      />
      <BellhopDash caption={finalCaption} />
    </div>
  )
}

export default SmartLoader
