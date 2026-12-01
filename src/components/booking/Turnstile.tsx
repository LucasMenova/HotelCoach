'use client'

/**
 * CAPTCHA opcional do motor de reservas direto — Cloudflare Turnstile.
 *
 * Variáveis de ambiente (as duas juntas; sem elas o motor segue sem CAPTCHA):
 *   NEXT_PUBLIC_TURNSTILE_SITE_KEY  site key pública (cliente, embutida no build)
 *   TURNSTILE_SECRET_KEY            secret key (só servidor: /api/book/[slug]/hold
 *                                   e /checkout validam em siteverify)
 * Crie o widget no painel da Cloudflare em modo "Managed", com os domínios do
 * app. Só a site key no ar, sem a secret, o token é enviado mas não validado;
 * só a secret, sem a site key, hold/checkout passam a falhar com 403.
 *
 * O script https://challenges.cloudflare.com/turnstile/v0/api.js carrega sob
 * demanda, só quando este widget monta (barra do carrinho e checkout do
 * motor). Tokens são de uso único: depois de cada chamada, `reset()`.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ''
export const turnstileEnabled = TURNSTILE_SITE_KEY.length > 0

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

type RenderOptions = {
  sitekey: string
  action?: string
  theme?: 'light' | 'dark' | 'auto'
  language?: string
  size?: 'normal' | 'flexible' | 'compact'
  appearance?: 'always' | 'execute' | 'interaction-only'
  callback?: (token: string) => void
  'expired-callback'?: () => void
  'error-callback'?: () => boolean | void
  'timeout-callback'?: () => void
}

type TurnstileApi = {
  render: (el: HTMLElement, opts: RenderOptions) => string
  reset: (id?: string) => void
  remove: (id?: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null

function loadTurnstile(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') return Promise.reject(new Error('ssr'))
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (scriptPromise) return scriptPromise
  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SCRIPT_SRC
    s.async = true
    s.defer = true
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile_missing')))
    s.onerror = () => {
      scriptPromise = null
      s.remove()
      reject(new Error('turnstile_load_failed'))
    }
    document.head.appendChild(s)
  })
  return scriptPromise
}

export type TurnstileHandle = { reset: () => void }

/** Estado do token + ref do widget. `consume()` devolve o token e já pede outro. */
export function useTurnstile() {
  const ref = useRef<TurnstileHandle>(null)
  const [token, setToken] = useState<string | null>(null)
  const consume = useCallback(() => {
    const t = token
    setToken(null)
    ref.current?.reset()
    return t
  }, [token])
  return { ref, token, setToken, consume, enabled: turnstileEnabled }
}

const LANG: Record<string, string> = { 'pt-BR': 'pt-br', en: 'en', es: 'es' }

export const TurnstileWidget = forwardRef<
  TurnstileHandle,
  { action: 'hold' | 'checkout'; onToken: (token: string | null) => void; className?: string }
>(function TurnstileWidget({ action, onToken, className }, ref) {
  const { theme, language, tt } = useTheme()
  const box = useRef<HTMLDivElement>(null)
  const widgetId = useRef<string | null>(null)
  const onTokenRef = useRef(onToken)
  onTokenRef.current = onToken
  const [failed, setFailed] = useState(false)

  useImperativeHandle(ref, () => ({
    reset: () => {
      if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current)
    },
  }))

  useEffect(() => {
    if (!turnstileEnabled) return
    let cancelled = false
    setFailed(false)
    loadTurnstile()
      .then((api) => {
        if (cancelled || !box.current) return
        widgetId.current = api.render(box.current, {
          sitekey: TURNSTILE_SITE_KEY,
          action,
          theme: theme === 'dark' ? 'dark' : 'light',
          language: LANG[language] ?? 'auto',
          size: 'flexible',
          callback: (t) => onTokenRef.current(t),
          'expired-callback': () => onTokenRef.current(null),
          'timeout-callback': () => onTokenRef.current(null),
          'error-callback': () => {
            onTokenRef.current(null)
            setFailed(true)
          },
        })
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current)
      widgetId.current = null
      onTokenRef.current(null)
    }
  }, [action, theme, language])

  if (!turnstileEnabled) return null
  return (
    <div className={cn('min-w-0', className)}>
      <div ref={box} className="min-h-[65px]" />
      {failed && (
        <p className="mt-1.5 inline-flex items-center gap-1.5 text-[12px] text-ink-400" role="status">
          <ShieldAlert size={14} strokeWidth={1.5} />
          {tt('book.captcha.loadFailed', 'A verificação de segurança não carregou. Recarregue a página ou desative bloqueadores para este site.')}
        </p>
      )}
    </div>
  )
})
