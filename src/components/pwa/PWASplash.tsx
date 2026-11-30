'use client'

/**
 * PWASplash — abertura do PWA Mobius Hotel.
 *
 * Comportamento:
 *   - Mostra apenas em "primeira render por sessão" (sessionStorage flag).
 *   - Detecta `display-mode: standalone` (PWA instalado) → splash longo (~1.6s).
 *   - Em web normal (browser) → splash curto (~700ms) — só pra dar identidade.
 *   - Visual: petróleo com luzes da aurora; monograma Möbius (MobiusMark)
 *     desenha as hastes + fita, ring verdigris expande, wordmark "Möbius"
 *     e descritor HOTEL sobem. No splash curto (web) o monograma entra
 *     pronto — o desenho só roda no splash longo (standalone).
 *
 * Motion (Design System v3):
 *   - Easing cubic-bezier(.2,.8,.2,1), sem bounce.
 *   - Motion serve identidade, não distração — sai sozinho, sem botão.
 *   - prefers-reduced-motion: tudo entra parado.
 *
 * Não-objetivos:
 *   - Sem framer-motion. CSS puro.
 *   - Sem persistir estado de splash entre sessões.
 *   - Sem bloquear inputs do app — fica em pointer-events: none ao sair.
 */

import * as React from 'react'
import { MobiusMark } from '@/components/brand/MobiusMark'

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
  const [long, setLong] = React.useState(false)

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
    setLong(standalone)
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
      data-long={long ? 'true' : 'false'}
      className="mh-splash"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2147483646,
        background:
          'radial-gradient(60% 50% at 12% 0%, rgba(31, 92, 94, 0.55), transparent 70%),' +
          'radial-gradient(50% 45% at 100% 100%, rgba(217, 98, 28, 0.18), transparent 70%),' +
          '#0E2A33',
        color: '#EDE4D3',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: phase === 'leaving' ? 0 : 1,
        pointerEvents: phase === 'leaving' ? 'none' : 'auto',
        transition: 'opacity 320ms cubic-bezier(.2,.8,.2,1)',
      }}
    >
      {/* Keyframes injetadas via dangerouslySetInnerHTML pra evitar
          dependência de styled-jsx no app router e manter o componente
          totalmente self-contained (não polui globals.css). O splash fica
          fora do FxProvider, então o desenho do monograma é acelerado aqui
          pra caber nos 1.6s do modo standalone. */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @keyframes mh-splash-mono-in {
              0%   { opacity: 0; transform: scale(.9); }
              100% { opacity: 1; transform: scale(1); }
            }
            @keyframes mh-splash-ring {
              0%   { opacity: .45; transform: scale(.9); }
              80%  { opacity: 0;   transform: scale(1.7); }
              100% { opacity: 0;   transform: scale(1.7); }
            }
            @keyframes mh-splash-up {
              0%   { opacity: 0; transform: translateY(10px); filter: blur(6px); }
              100% { opacity: 1; transform: translateY(0); filter: blur(0); }
            }
            @media (prefers-reduced-motion: no-preference) {
              .mh-splash .mh-splash-mono { animation: mh-splash-mono-in 360ms cubic-bezier(.2,.8,.2,1) both; }
              .mh-splash .mh-splash-ring { animation: mh-splash-ring 1100ms cubic-bezier(.2,.8,.2,1) 40ms both; }
              .mh-splash .mh-splash-word { animation: mh-splash-up 320ms cubic-bezier(.2,.8,.2,1) 60ms both; }
              .mh-splash .mh-splash-descritor { animation: mh-splash-up 320ms cubic-bezier(.2,.8,.2,1) 120ms both; }
              /* Splash longo (PWA instalado): o monograma desenha antes do nome */
              .mh-splash[data-long="true"] .mh-splash-mono { animation-duration: 520ms; }
              .mh-splash[data-long="true"] .mh-splash-ring { animation-duration: 1400ms; animation-delay: 200ms; }
              .mh-splash[data-long="true"] .mh-splash-word { animation-duration: 420ms; animation-delay: 380ms; }
              .mh-splash[data-long="true"] .mh-splash-descritor { animation-duration: 420ms; animation-delay: 560ms; }
              .mh-splash .mh-mark-draw :is(line, path) { animation-duration: 640ms; }
              .mh-splash .mh-mark-draw :is(line, path):nth-child(2) { animation-delay: 60ms; }
              .mh-splash .mh-mark-draw :is(line, path):nth-child(3) { animation-delay: 140ms; }
              .mh-splash .mh-mark-draw :is(line, path):nth-child(4) { animation-delay: 190ms; }
              .mh-splash .mh-mark-draw :is(line, path):nth-child(5) { animation-delay: 240ms; }
              .mh-splash .mh-mark-draw :is(line, path):nth-child(6) { animation-delay: 290ms; }
              .mh-splash .mh-mark-draw .mh-mark-twist { animation-duration: 480ms; animation-delay: 560ms; }
            }
          `,
        }}
      />

      {/* Monograma + ring */}
      <div style={{ position: 'relative', width: 112, height: 112 }}>
        <span
          className="mh-splash-ring"
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: 32,
            border: '1.5px solid rgba(134, 175, 168, 0.7)',
          }}
        />
        <span
          className="mh-splash-mono"
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: 32,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(22, 55, 65, 0.6)',
            border: '1px solid rgba(237, 228, 211, 0.12)',
            boxShadow: 'inset 0 1px 0 rgba(237, 228, 211, 0.12), 0 24px 50px -20px rgba(4, 18, 22, 0.8)',
          }}
        >
          <MobiusMark size={64} color="#EDE4D3" animated={long} />
        </span>
      </div>

      {/* Wordmark "Möbius" */}
      <span
        className="mh-splash-word"
        style={{
          marginTop: 28,
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontWeight: 400,
          fontSize: 40,
          letterSpacing: '-0.015em',
          color: '#EDE4D3',
          lineHeight: 1,
        }}
      >
        Möbius
      </span>

      {/* Descritor HOTEL — JetBrains Mono, padrão Logo */}
      <span
        className="mh-splash-descritor"
        style={{
          marginTop: 10,
          fontFamily: '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace',
          fontWeight: 500,
          fontSize: 11,
          letterSpacing: '0.34em',
          textTransform: 'uppercase',
          color: '#C7BEA8',
          paddingLeft: '0.34em',
        }}
      >
        Hotel
      </span>
    </div>
  )
}

export default PWASplash
