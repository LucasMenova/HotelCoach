'use client'

/**
 * CookieBanner — opt-in granular pra cookies não essenciais.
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
      <div className="card-luxury p-5 bg-bone-50 border border-bone-200 shadow-lg animate-slide-up">
        <div className="flex items-start gap-3 mb-3">
          <Cookie size={18} strokeWidth={1.5} className="text-ink-500 mt-0.5 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p id="cookie-banner-title" className="font-display text-ink-700 text-base">
              Cookies
            </p>
            <p className="text-[13px] text-ink-500 mt-1 leading-relaxed">
              Usamos cookies essenciais sempre (login, idioma). Os demais —
              funcionais e analytics — só com seu consentimento.
              {' '}
              <Link href="/privacy#cookies" className="underline hover:text-sage-700">
                detalhes
              </Link>
              .
            </p>
          </div>
        </div>

        {advanced ? (
          <div className="space-y-2 mb-3 pl-7 text-[13px]">
            <label className="flex items-center justify-between cursor-pointer">
              <span>Essenciais (login, idioma)</span>
              <input type="checkbox" checked disabled className="rounded h-4 w-4 accent-sage-500 opacity-60" />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span>Funcionais (tema, layout)</span>
              <input
                type="checkbox"
                checked={functional}
                onChange={(e) => setFunctional(e.target.checked)}
                className="rounded h-4 w-4 accent-sage-500"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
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

        <div className="flex flex-wrap gap-2 justify-end pt-2 border-t border-bone-200">
          {!advanced && (
            <button
              onClick={() => setAdvanced(true)}
              className="text-xs text-ink-500 hover:text-ink-700 inline-flex items-center gap-1 px-2"
            >
              <Settings size={12} strokeWidth={1.5} />
              personalizar
            </button>
          )}
          <button
            onClick={rejectAll}
            className="text-xs text-ink-500 hover:text-ink-700 px-3 py-1.5 rounded-full border border-bone-200 hover:bg-bone-100 transition-colors"
          >
            só essenciais
          </button>
          {advanced ? (
            <button
              onClick={saveCustom}
              className="text-xs bg-ink-700 hover:bg-ink-600 text-bone-50 px-3 py-1.5 rounded-full transition-colors"
            >
              salvar preferências
            </button>
          ) : (
            <button
              onClick={acceptAll}
              className="text-xs bg-clay-400 hover:bg-clay-500 text-white px-3 py-1.5 rounded-full transition-colors"
            >
              aceitar tudo
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
