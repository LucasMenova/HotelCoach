'use client'

/**
 * PushPermissionBubble — bolha que aparece no chat pedindo permissão pra
 * notificações. Latência zero: aparece imediato; sem delay artificial.
 *
 * Estratégia por plataforma:
 *   - Android/desktop com PushManager: pede permissão direta.
 *   - iOS sem PWA standalone: NÃO mostra bubble (Apple bloqueia). O
 *     PWAInstallBanner (layout root) já guia o usuário a instalar antes.
 *   - iOS em PWA standalone: pede permissão (iOS 16.4+).
 *
 * Persistência:
 *   - Se `denied`, não pede de novo (perdemos a permissão pra sempre nesse
 *     device até o user resetar manualmente).
 *   - Se `subscribed`, esconde.
 *   - Se `default` e usuário dismissou, não pede de novo nessa sessão
 *     (sessionStorage). Em sessões futuras, volta a oferecer.
 */
import { useState } from 'react'
import { Bell, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatPush } from '@/hooks/useChatPush'

const SESSION_DISMISS_KEY = 'domus_push_bubble_dismissed'

export function PushPermissionBubble() {
  const { status, supported, isIOS, isStandalone, subscribe } = useChatPush()
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === 'undefined') return false
    try { return sessionStorage.getItem(SESSION_DISMISS_KEY) === '1' } catch { return false }
  })
  const [busy, setBusy] = useState(false)

  // Esconde se: já está assinado, denied, unsupported, dismissou nesta sessão
  if (!supported) return null
  if (status === 'subscribed' || status === 'denied') return null
  if (dismissed) return null

  // iOS sem standalone — banner do layout cuida do install primeiro
  if (isIOS && !isStandalone) return null

  const dismiss = () => {
    setDismissed(true)
    try { sessionStorage.setItem(SESSION_DISMISS_KEY, '1') } catch {}
  }

  const handleSubscribe = async () => {
    setBusy(true)
    const ok = await subscribe()
    setBusy(false)
    if (ok) {
      toast.success('Notificações ativadas.')
    } else {
      toast.error('Não foi possível ativar.')
    }
  }

  return (
    <div
      role="dialog"
      aria-label="Permitir notificações"
      style={{
        position: 'fixed',
        right: 16, bottom: 16,
        zIndex: 50,
        background: '#0E2A33',
        color: '#F7F2E8',
        borderRadius: 14,
        padding: 14,
        maxWidth: 340,
        boxShadow: '0 12px 32px rgba(14, 42, 51,0.18)',
        fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
      }}
    >
      <span aria-hidden style={{
        width: 36, height: 36, borderRadius: '50%',
        background: '#1F5C5E',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
      }}>
        <Bell size={18} strokeWidth={1.5} color="#F7F2E8" />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontFamily: 'Fraunces, ui-serif, Georgia, serif',
          fontWeight: 500, fontSize: 16, letterSpacing: '-0.015em', marginBottom: 4,
        }}>
          Receber mensagens
        </div>
        <div style={{ fontSize: 12.5, color: '#D2C4A8', marginBottom: 10 }}>
          Ative notificações pra ouvir quando alguém da equipe mandar algo, mesmo com o app fechado.
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            onClick={handleSubscribe}
            disabled={busy}
            style={{
              background: '#D9621C', color: '#F7F2E8',
              border: 'none', borderRadius: 999,
              padding: '7px 14px', fontSize: 13, fontWeight: 500,
              cursor: busy ? 'wait' : 'pointer',
              opacity: busy ? 0.7 : 1,
              fontFamily: 'inherit',
            }}
          >
            {busy ? 'Ativando…' : 'Ativar'}
          </button>
          <button
            type="button"
            onClick={dismiss}
            style={{
              background: 'transparent',
              color: '#93A5A6',
              border: 'none', borderRadius: 999,
              padding: '7px 12px', fontSize: 13,
              cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            Agora não
          </button>
        </div>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Fechar"
        style={{
          background: 'transparent', border: 'none',
          color: '#5D7479', cursor: 'pointer', padding: 4,
          alignSelf: 'flex-start',
        }}
      >
        <X size={16} strokeWidth={1.5} />
      </button>
    </div>
  )
}

export default PushPermissionBubble
