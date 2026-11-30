'use client'

/**
 * PWAInstallBanner — convite calmo pra instalar o Mobius Hotel.
 *
 * Estratégia por plataforma:
 *   - Android/Chrome/Edge desktop: captura `beforeinstallprompt` → botão direto.
 *   - iOS Safari: não tem evento. Mostramos tutorial visual ("Compartilhar →
 *     Adicionar à tela inicial") com ícones Lucide.
 *   - Já instalado: oculta tudo (display-mode standalone).
 *
 * Por que importa:
 *   - Push notification em iOS 16.4+ exige PWA instalado (Apple).
 *   - Sem este banner, usuário iOS nunca vai descobrir o "Adicionar à
 *     tela inicial" → push fica inutilizável → fluxo de chat morre.
 *
 * UX (DOMUS §1):
 *   - Calmo, sem exclamação. "Instalar Mobius Hotel" — não "Baixe agora!!".
 *   - Aparece só após N segundos de uso (não bloqueia primeira impressão).
 *   - Dismiss persiste em localStorage por 14 dias.
 */

import * as React from 'react'
import { X, Share, Plus, Download, Smartphone } from 'lucide-react'

const DISMISS_KEY = 'domus_install_dismissed_at'
const DISMISS_DAYS = 14
// Latência zero (diretriz Mobius Hotel): sem delay artificial — banner pronto no
// 1º paint. O splash (z-index 2147483646) cobre por cima naturalmente,
// então o banner já está montado quando o splash faz fade-out.
const SHOW_AFTER_MS = 0

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true
  if ((window.navigator as unknown as { standalone?: boolean }).standalone) return true
  return false
}

function isIOS(): boolean {
  if (typeof window === 'undefined') return false
  const ua = window.navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) && !(window as unknown as { MSStream?: unknown }).MSStream
}

function isDismissed(): boolean {
  if (typeof window === 'undefined') return true
  try {
    const at = localStorage.getItem(DISMISS_KEY)
    if (!at) return false
    const ts = parseInt(at, 10)
    if (!Number.isFinite(ts)) return false
    const ageDays = (Date.now() - ts) / (1000 * 60 * 60 * 24)
    return ageDays < DISMISS_DAYS
  } catch {
    return false
  }
}

export function PWAInstallBanner() {
  const [show, setShow] = React.useState(false)
  const [iosTutorial, setIosTutorial] = React.useState(false)
  const promptEvent = React.useRef<BeforeInstallPromptEvent | null>(null)

  React.useEffect(() => {
    if (typeof window === 'undefined') return
    if (isStandalone()) return // já instalado
    if (isDismissed()) return

    let timer: ReturnType<typeof setTimeout> | null = null

    const onBeforeInstall = (e: Event) => {
      e.preventDefault()
      promptEvent.current = e as BeforeInstallPromptEvent
      timer = setTimeout(() => setShow(true), SHOW_AFTER_MS)
    }

    window.addEventListener('beforeinstallprompt', onBeforeInstall)

    // iOS não dispara beforeinstallprompt — mostra tutorial após delay.
    if (isIOS()) {
      timer = setTimeout(() => setShow(true), SHOW_AFTER_MS)
    }

    // Se foi instalado durante a sessão, esconde.
    const onInstalled = () => setShow(false)
    window.addEventListener('appinstalled', onInstalled)

    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const dismiss = () => {
    setShow(false)
    setIosTutorial(false)
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()))
    } catch {}
  }

  const installAndroid = async () => {
    if (!promptEvent.current) return
    try {
      await promptEvent.current.prompt()
      const choice = await promptEvent.current.userChoice
      if (choice.outcome === 'accepted') setShow(false)
      promptEvent.current = null
    } catch {
      // ignore — usuário pode cancelar
    }
  }

  const openIosTutorial = () => setIosTutorial(true)

  if (!show) return null

  if (iosTutorial && isIOS()) {
    return (
      <div
        role="dialog"
        aria-label="Instalar Mobius Hotel no iPhone"
        style={{
          position: 'fixed',
          left: 16, right: 16, bottom: 16,
          zIndex: 60,
          background: '#0E2A33',
          color: '#F7F2E8',
          borderRadius: 14,
          padding: 18,
          boxShadow: '0 12px 32px rgba(14, 42, 51,0.18)',
          fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
          maxWidth: 480,
          margin: '0 auto',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <Smartphone size={20} strokeWidth={1.5} style={{ marginTop: 2, color: '#B7D0CB' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{
              fontFamily: 'Fraunces, ui-serif, Georgia, serif',
              fontWeight: 500,
              fontSize: 18,
              letterSpacing: '-0.015em',
              marginBottom: 8,
            }}>
              Adicionar Mobius Hotel à tela inicial
            </div>
            <ol style={{ margin: 0, paddingLeft: 0, listStyle: 'none', fontSize: 14, lineHeight: 1.6, color: '#E3D8C3' }}>
              <li style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <span style={{ fontFamily: 'Fraunces, serif', color: '#B7D0CB', minWidth: 16 }}>1</span>
                <span>Toque em</span>
                <Share size={16} strokeWidth={1.5} />
                <span>(Compartilhar) na barra do Safari</span>
              </li>
              <li style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <span style={{ fontFamily: 'Fraunces, serif', color: '#B7D0CB', minWidth: 16 }}>2</span>
                <span>Role e toque em</span>
                <Plus size={16} strokeWidth={1.5} />
                <span>Adicionar à Tela Inicial</span>
              </li>
              <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontFamily: 'Fraunces, serif', color: '#B7D0CB', minWidth: 16 }}>3</span>
                <span>Confirme — pronto.</span>
              </li>
            </ol>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Fechar"
            style={{
              background: 'transparent', border: 'none', color: '#93A5A6',
              cursor: 'pointer', padding: 4, borderRadius: 6,
            }}
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
      </div>
    )
  }

  // Banner padrão (Android + iOS antes do tutorial)
  return (
    <div
      role="dialog"
      aria-label="Instalar Mobius Hotel"
      style={{
        position: 'fixed',
        left: 16, right: 16, bottom: 16,
        zIndex: 60,
        background: '#F7F2E8',
        border: '1px solid #E3D8C3',
        borderRadius: 14,
        padding: 14,
        boxShadow: '0 12px 32px rgba(14, 42, 51,0.10)',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
        maxWidth: 480,
        margin: '0 auto',
      }}
    >
      <span
        aria-hidden
        style={{
          width: 40, height: 40, borderRadius: '50%',
          background: '#1F5C5E', color: '#F7F2E8',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontStyle: 'italic', fontWeight: 400, fontSize: 24,
          letterSpacing: '-0.025em', lineHeight: 1, flexShrink: 0,
        }}
      >D</span>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontWeight: 500, fontSize: 16, color: '#0E2A33', letterSpacing: '-0.015em',
        }}>
          Instalar Mobius Hotel
        </div>
        <div style={{ fontSize: 12.5, color: '#5D7479', marginTop: 2 }}>
          {isIOS() ? 'Tela cheia + notificações no iPhone' : 'Acesso direto, offline e notificações'}
        </div>
      </div>

      <button
        type="button"
        onClick={isIOS() ? openIosTutorial : installAndroid}
        style={{
          background: '#D9621C', color: '#F7F2E8',
          border: 'none', borderRadius: 999,
          padding: '8px 16px', fontSize: 13, fontWeight: 500,
          cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
          fontFamily: 'inherit', letterSpacing: '-0.005em',
        }}
      >
        <Download size={14} strokeWidth={1.5} />
        Instalar
      </button>

      <button
        type="button"
        onClick={dismiss}
        aria-label="Fechar"
        style={{
          background: 'transparent', border: 'none',
          color: '#93A5A6', cursor: 'pointer', padding: 4, borderRadius: 6,
          display: 'inline-flex',
        }}
      >
        <X size={16} strokeWidth={1.5} />
      </button>
    </div>
  )
}

export default PWAInstallBanner
