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
import { motion, useReducedMotion } from 'framer-motion'
import { BellRing, Loader2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatPush } from '@/hooks/useChatPush'
import { useFx } from '@/components/fx/FxProvider'

const SESSION_DISMISS_KEY = 'domus_push_bubble_dismissed'

export function PushPermissionBubble() {
  const { status, supported, isIOS, isStandalone, subscribe } = useChatPush()
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === 'undefined') return false
    try { return sessionStorage.getItem(SESSION_DISMISS_KEY) === '1' } catch { return false }
  })
  const [busy, setBusy] = useState(false)
  const { mode } = useFx()
  const reduce = useReducedMotion()
  const rich = mode === 'full' && !reduce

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
    <motion.div
      role="dialog"
      aria-label="Permitir notificações"
      className="glass-strong liquid-edge fixed right-3 left-3 sm:left-auto bottom-[calc(env(safe-area-inset-bottom,0px)+96px)] md:bottom-5 md:right-5 z-50 sm:max-w-[360px] rounded-[22px] p-4 flex items-start gap-3"
      initial={rich ? { opacity: 0, y: 18, scale: 0.97 } : false}
      animate={{ opacity: 1, y: 0, scale: 1, transitionEnd: { transform: 'none' } }}
      transition={{ duration: 0.4, ease: [0.2, 0.8, 0.2, 1], delay: rich ? 0.2 : 0 }}
    >
      <span
        aria-hidden
        className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-sage-600 bg-sage-500/10 border border-sage-500/20"
      >
        <BellRing size={18} strokeWidth={1.5} />
      </span>
      <div className="flex-1 min-w-0">
        <p className="font-display text-[18px] leading-tight text-ink-700">Receber mensagens</p>
        <p className="text-[13px] text-ink-400 mt-1 leading-relaxed">
          Ative notificações pra saber quando a equipe escrever, mesmo com o app fechado.
        </p>
        <div className="flex items-center gap-2 mt-3">
          <button
            type="button"
            onClick={handleSubscribe}
            disabled={busy}
            className="cc-btn-primary !px-4 !py-2 !text-[13px]"
          >
            {busy && <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />}
            {busy ? 'Ativando…' : 'Ativar'}
          </button>
          <button type="button" onClick={dismiss} className="cc-btn-ghost !px-3 !py-2 !text-[13px]">
            Agora não
          </button>
        </div>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Fechar"
        className="w-8 h-8 -mt-1 -mr-1 rounded-full flex items-center justify-center text-ink-400 hover:text-ink-700 hover:bg-white/40 dark:hover:bg-white/[0.06] transition-colors shrink-0"
      >
        <X size={16} strokeWidth={1.5} />
      </button>
    </motion.div>
  )
}

export default PushPermissionBubble
