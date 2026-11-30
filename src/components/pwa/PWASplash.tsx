'use client'

/**
 * PWASplash — abertura do PWA Mobius Hotel.
 *
 * Comportamento:
 *   - Mostra apenas em "primeira render por sessão" (sessionStorage flag).
 *   - Detecta `display-mode: standalone` (PWA instalado) → splash longo (~1.6s).
 *   - Em web normal (browser) → splash curto (~700ms) — só pra dar identidade.
 *   - Animação: monograma D pulsa, ring sage expande, wordmark + descritor surgem.
 *
 * Filosofia DOMUS (§6):
 *   - 200-300ms sem bounce. Cubic-bezier(.2,.7,.2,1).
 *   - Motion serve identidade, não distração — sai sozinho, sem botão.
 *
 * Não-objetivos:
 *   - Sem framer-motion. CSS puro.
 *   - Sem persistir estado de splash entre sessões.
 *   - Sem bloquear inputs do app — fica em pointer-events: none ao sair.
 */

import * as React from 'react'

const SESSION_FLAG = 'domus_splash_shown'

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  // Android/Chrome/Edge — display-mode CSS.
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true
  // iOS Safari — propriedade legada navigator.standalone.
  if ((window.navigator as unknown as { standalone?: boolean }).standalone) return true
  return false
}

export function PWASplash() {
  const [phase, setPhase] = React.useState<'mount' | 'visible' | 'leaving' | 'gone'>('mount')

  React.useEffect(() => {
    if (typeof window === 'undefined') return

    // Só mostra uma vez por sessão.
    try {
      if (sessionStorage.getItem(SESSION_FLAG) === '1') {
        setPhase('gone')
        return
      }
      sessionStorage.setItem(SESSION_FLAG, '1')
    } catch {
      // Modo privado pode bloquear sessionStorage — segue mostrando uma vez.
    }

    const standalone = isStandalone()
    const totalMs = standalone ? 1600 : 700
    const leaveAt = totalMs - 320 // duração do fade-out

    requestAnimationFrame(() => setPhase('visible'))
    const t1 = setTimeout(() => setPhase('leaving'), leaveAt)
    const t2 = setTimeout(() => setPhase('gone'), totalMs)

    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [])

  if (phase === 'gone') return null

  return (
    <div
      aria-hidden
      data-phase={phase}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2147483646,
        background: '#F7F2E8',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: phase === 'leaving' ? 0 : 1,
        pointerEvents: phase === 'leaving' ? 'none' : 'auto',
        transition: 'opacity 320ms cubic-bezier(.2,.7,.2,1)',
      }}
    >
      {/* Keyframes injetadas via dangerouslySetInnerHTML pra evitar
          dependência de styled-jsx no app router e manter o componente
          totalmente self-contained (não polui globals.css). */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @keyframes domus-splash-mono-in {
              0%   { opacity: 0; transform: scale(.86); }
              60%  { opacity: 1; transform: scale(1.05); }
              100% { opacity: 1; transform: scale(1); }
            }
            @keyframes domus-splash-ring {
              0%   { opacity: .35; transform: scale(.92); }
              80%  { opacity: 0;   transform: scale(1.6); }
              100% { opacity: 0;   transform: scale(1.6); }
            }
            @keyframes domus-splash-word-up {
              0%   { opacity: 0; transform: translateY(8px); }
              100% { opacity: 1; transform: translateY(0); }
            }
            .domus-splash-mono {
              animation: domus-splash-mono-in 720ms cubic-bezier(.2,.7,.2,1) both;
            }
            .domus-splash-ring {
              animation: domus-splash-ring 1400ms cubic-bezier(.2,.7,.2,1) 240ms both;
            }
            .domus-splash-word {
              animation: domus-splash-word-up 380ms cubic-bezier(.2,.7,.2,1) 520ms both;
            }
            .domus-splash-descritor {
              animation: domus-splash-word-up 380ms cubic-bezier(.2,.7,.2,1) 720ms both;
            }
          `,
        }}
      />

      {/* Monograma + ring */}
      <div style={{ position: 'relative', width: 96, height: 96 }}>
        <span
          className="domus-splash-ring"
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            border: '1.5px solid #1F5C5E',
          }}
        />
        <span
          className="domus-splash-mono"
          style={{
            position: 'absolute',
            inset: 0,
            background: '#1F5C5E',
            color: '#F7F2E8',
            borderRadius: '50%',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: 'Fraunces, ui-serif, Georgia, serif',
            fontStyle: 'italic',
            fontWeight: 400,
            fontSize: 60,
            lineHeight: 1,
            letterSpacing: '-0.025em',
            fontVariationSettings: '"opsz" 144',
          }}
        >
          D
        </span>
      </div>

      {/* Wordmark "Mobius Hotel" */}
      <span
        className="domus-splash-word"
        style={{
          marginTop: 26,
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontWeight: 500,
          fontSize: 36,
          letterSpacing: '-0.025em',
          color: '#0E2A33',
          lineHeight: 1,
        }}
      >
        Mobius Hotel
      </span>

      {/* Descritor "Hotels" — itálico sage, padrão Logo */}
      <span
        className="domus-splash-descritor"
        style={{
          marginTop: 8,
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontStyle: 'italic',
          fontWeight: 400,
          fontSize: 17,
          color: '#1F5C5E',
          letterSpacing: '0.005em',
        }}
      >
        Hotels
      </span>
    </div>
  )
}

export default PWASplash
