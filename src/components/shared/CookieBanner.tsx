'use client'

/**
 * CookieBanner — opt-in granular pra cookies não essenciais.
 * Visual Mobius Hotel: painel glass-strong com borda líquida, pílulas.
 *
 * Aparece na primeira visita (sem flag `domus_cookie_consent` em
 * localStorage). Permite ao usuário escolher cookies funcionais e
 * analytics separadamente. Essenciais (login, idioma) sempre ON.
 *
 * Quando o usuário decide, salva em localStorage:
 *   domus_cookie_consent = {
 *     decidedAt: ISO,
 *     functional: bool,
 *     analytics: bool,
 *   }
 *
 * E persiste no banco via `/api/account/cookie-consent` (se logado)
 * pra retroalimentar o `/settings/account` se o usuário trocar de
 * dispositivo. Banner some após decisão.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Cookie, Settings } from 'lucide-react'

const STORAGE_KEY = 'domus_cookie_consent'

type Consent = {
  decidedAt: string
  functional: boolean
  analytics: boolean
}

export function CookieBanner() {
  const [show, setShow] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [functional, setFunctional] = useState(false)
  const [analytics, setAnalytics] = useState(false)

  useEffect(() => {
    // Decisão já tomada? Não mostra.
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Consent
        if (parsed.decidedAt) return
      }
    } catch {}
    // Mostra com um pequeno delay pra não competir com hero/splash
    const t = setTimeout(() => setShow(true), 600)
    return () => clearTimeout(t)
  }, [])

  function persist(consent: Consent) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(consent))
    } catch {}
    setShow(false)
    // Fire-and-forget pro backend — não bloqueia o banner sumir
    fetch('/api/account/cookie-consent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(consent),
    }).catch(() => {})
  }

  function acceptAll() {
    persist({
      decidedAt: new Date().toISOString(),
      functional: true,
      analytics: true,
    })
  }

  function rejectAll() {
    persist({
      decidedAt: new Date().toISOString(),
      functional: false,
      analytics: false,
    })
  }

  function saveCustom() {
    persist({
      decidedAt: new Date().toISOString(),
      functional,
      analytics,
    })
  }

  if (!show) return null

  return (
    <div
      role="dialog"
      aria-labelledby="cookie-banner-title"
      className="fixed bottom-4 left-4 right-4 md:left-auto md:right-6 md:bottom-6 md:max-w-md z-[60]"
    >
      <div className="glass-strong liquid-edge rounded-[24px] p-5 animate-slide-up">
        <div className="flex items-start gap-3 mb-3">
          <span
            aria-hidden
            className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-bone-100 text-ink-500"
          >
            <Cookie size={16} strokeWidth={1.5} />
          </span>
          <div className="flex-1 min-w-0">
            <p className="kicker mb-1">Privacidade</p>
            <p id="cookie-banner-title" className="font-display text-ink-700 text-[20px] leading-tight tracking-[-0.015em]">
              Cookies
            </p>
            <p className="text-[13px] text-ink-400 mt-1.5 leading-relaxed">
              Essenciais (login, idioma) sempre. Funcionais e analytics, só com
              seu consentimento.{' '}
              <Link href="/privacy#cookies" className="underline decoration-bone-300 underline-offset-2 hover:text-sage-600 hover:decoration-sage-400 transition-colors">
                detalhes
              </Link>
              .
            </p>
          </div>
        </div>

        {advanced ? (
          <div className="space-y-1 mb-3 ml-12 text-[13px] text-ink-500 animate-fade-in">
            <label className="flex items-center justify-between gap-3 rounded-[12px] px-2 py-1.5 cursor-not-allowed">
              <span>Essenciais (login, idioma)</span>
              <input type="checkbox" checked disabled className="rounded h-4 w-4 accent-sage-500 opacity-60" />
            </label>
            <label className="flex items-center justify-between gap-3 rounded-[12px] px-2 py-1.5 cursor-pointer transition-colors hover:bg-[var(--glass-tint)]">
              <span>Funcionais (tema, layout)</span>
              <input
                type="checkbox"
                checked={functional}
                onChange={(e) => setFunctional(e.target.checked)}
                className="rounded h-4 w-4 accent-sage-500"
              />
            </label>
            <label className="flex items-center justify-between gap-3 rounded-[12px] px-2 py-1.5 cursor-pointer transition-colors hover:bg-[var(--glass-tint)]">
              <span>Analytics (estatísticas anônimas)</span>
              <input
                type="checkbox"
                checked={analytics}
                onChange={(e) => setAnalytics(e.target.checked)}
                className="rounded h-4 w-4 accent-sage-500"
              />
            </label>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 justify-end pt-3 border-t border-bone-200">
          {!advanced && (
            <button
              type="button"
              onClick={() => setAdvanced(true)}
              className="cc-btn-ghost !px-3 !py-1.5 !text-xs mr-auto"
            >
              <Settings size={12} strokeWidth={1.5} />
              personalizar
            </button>
          )}
          <button
            type="button"
            onClick={rejectAll}
            className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs"
          >
            só essenciais
          </button>
          {advanced ? (
            <button
              type="button"
              onClick={saveCustom}
              className="cc-btn-primary !px-3.5 !py-1.5 !text-xs"
            >
              salvar preferências
            </button>
          ) : (
            <button
              type="button"
              onClick={acceptAll}
              className="cc-btn-primary !px-3.5 !py-1.5 !text-xs"
            >
              aceitar tudo
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
