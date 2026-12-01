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
 * UX (Design System v3):
 *   - Calmo, sem exclamação. "Instalar Mobius Hotel" — não "Baixe agora!!".
 *   - Pílula de vidro forte com borda líquida; tutorial iOS em petróleo.
 *   - Aparece só após N segundos de uso (não bloqueia primeira impressão).
 *   - Dismiss persiste em localStorage por 14 dias.
 */

import * as React from 'react'
import { X, Share, Plus, Download, Smartphone } from 'lucide-react'
import { MobiusMark } from '@/components/brand/MobiusMark'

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
        className="cc-card-quiet fixed inset-x-4 bottom-4 z-[60] mx-auto max-w-[480px] !p-5 animate-slide-up"
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-bone-100/10 text-sage-200">
            <Smartphone size={18} strokeWidth={1.5} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="mob-kicker mb-1">Tela inicial</p>
            <p className="font-display text-[19px] leading-tight tracking-[-0.015em] text-bone-100">
              Adicionar Mobius Hotel
            </p>
            <ol className="mt-3 space-y-2 text-[14px] leading-snug text-bone-200">
              <li className="flex items-center gap-2">
                <span className="w-5 font-mono text-[11px] text-sage-300">01</span>
                <span>Toque em</span>
                <Share size={16} strokeWidth={1.5} aria-label="Compartilhar" />
                <span>na barra do Safari</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="w-5 font-mono text-[11px] text-sage-300">02</span>
                <span>Escolha</span>
                <Plus size={16} strokeWidth={1.5} aria-hidden />
                <span>Adicionar à Tela de Início</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="w-5 font-mono text-[11px] text-sage-300">03</span>
                <span>Confirme em Adicionar</span>
              </li>
            </ol>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Fechar"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-bone-300 transition-colors duration-mh-fast hover:bg-bone-100/10 hover:text-bone-100"
          >
            <X size={16} strokeWidth={1.5} />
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
      className="glass-strong liquid-edge fixed inset-x-4 bottom-4 z-[60] mx-auto flex max-w-[480px] items-center gap-3 !rounded-[22px] p-3 pr-2 animate-slide-up"
    >
      <span
        aria-hidden
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-ink-700 shadow-glass ring-1 ring-inset ring-bone-100/10"
      >
        <MobiusMark size={24} color="#EDE4D3" />
      </span>

      <div className="min-w-0 flex-1">
        <p className="font-display text-[16px] leading-tight tracking-[-0.015em] text-ink-700">Instalar Mobius Hotel</p>
        <p className="mt-0.5 truncate text-[12.5px] text-ink-400">
          {isIOS() ? 'Tela cheia e notificações no iPhone' : 'Acesso direto, offline e notificações'}
        </p>
      </div>

      <button
        type="button"
        onClick={isIOS() ? openIosTutorial : installAndroid}
        className="cc-btn-primary shrink-0 !px-4 !py-2 !text-[13px]"
      >
        <Download size={14} strokeWidth={1.5} />
        Instalar
      </button>

      <button
        type="button"
        onClick={dismiss}
        aria-label="Fechar"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-400 transition-colors duration-mh-fast hover:bg-ink-700/5 hover:text-ink-700 dark:hover:bg-bone-100/10"
      >
        <X size={16} strokeWidth={1.5} />
      </button>
    </div>
  )
}

export default PWAInstallBanner
