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
 * Antes do delay, retorna fundo bone-50 vazio (não há nada pra mostrar e
 * loadings curtos passam despercebidos — UX limpa). Após delay, fade-in
 * suave do BellhopDash.
 */

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { BellhopDash } from './BellhopDash'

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
    // Tela limpa — loading curto (<5s), dispensado pelo user, ou apenas
    // bone-50 enquanto espera. Apenas um indicador discreto pra não ficar
    // vazio puro caso a espera continue.
    return (
      <div
        aria-hidden
        style={{
          minHeight: '100vh', background: '#F7F2E8',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        {dismissed && (
          <span
            style={{
              width: 22, height: 22, borderRadius: '50%',
              border: '1.5px solid #1F5C5E', borderTopColor: 'transparent',
              animation: 'domus-spin 800ms linear infinite',
            }}
          />
        )}
        <style
          dangerouslySetInnerHTML={{
            __html: `@keyframes domus-spin { to { transform: rotate(360deg) } }`,
          }}
        />
      </div>
    )
  }

  const finalCaption = offline
    ? 'Sem internet · espaço, seta ou toque pra pular as malas'
    : caption ?? 'Carregando · espaço, seta ou toque pra pular as malas'

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#F7F2E8',
        padding: '0 16px',
        position: 'relative',
        animation: 'domus-loader-in 240ms cubic-bezier(.2,.7,.2,1) both',
      }}
    >
      <style
        dangerouslySetInnerHTML={{
          __html: `@keyframes domus-loader-in { from { opacity: 0 } to { opacity: 1 } }`,
        }}
      />

      <BellhopDash caption={finalCaption} />

      {/* Caixa explicativa + botão ESC */}
      <div
        role="region"
        aria-label="Sair do jogo"
        style={{
          marginTop: 16,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 10,
          fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
          color: '#5D7479',
          fontSize: 12.5,
          textAlign: 'center',
          maxWidth: 460,
        }}
      >
        <p style={{ margin: 0, lineHeight: 1.5 }}>
          Carregamento está demorando mais que o normal.
          {' '}Aperte <kbd style={{
            display: 'inline-block',
            padding: '1px 7px',
            background: '#F7F2E8',
            border: '1px solid #D2C4A8',
            borderRadius: 6,
            fontFamily: 'IBM Plex Mono, monospace',
            fontSize: 11,
            color: '#0E2A33',
            margin: '0 2px',
          }}>ESC</kbd> pra voltar ao sistema.
        </p>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '7px 16px',
            background: '#F7F2E8',
            border: '1px solid #D2C4A8',
            borderRadius: 999,
            color: '#0E2A33',
            fontSize: 12.5,
            fontWeight: 500,
            fontFamily: 'inherit',
            cursor: 'pointer',
            letterSpacing: '-0.005em',
          }}
        >
          <X size={14} strokeWidth={1.5} />
          Voltar ao sistema
        </button>
      </div>
    </div>
  )
}

export default SmartLoader
