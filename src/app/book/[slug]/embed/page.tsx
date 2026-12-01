'use client'

/**
 * /book/[slug]/embed — widget do motor para o site do hotel (iframe).
 *
 * Carregado por public/mobius-book.js (snippet no painel). Modos:
 *   ?mode=bar       datas + hóspedes + botão (padrão, ~130px)
 *   ?mode=calendar  calendário de preços + botão
 * O botão abre o motor completo (target _top ou _blank) com datas,
 * hóspedes e atribuição (utm_medium=widget, embed_host) preenchidos.
 * Informa a altura ao site pai por postMessage ('mobius-book:resize').
 * Os banners globais (splash do PWA, cookies, instalar app) não aparecem
 * dentro do iframe; o widget não grava cookies.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { ArrowRight, CalendarDays, Minus, Plus, Users } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { diffDays, formatDayMonth, safeAccent } from '@/lib/booking/format'
import type { EnginePublic, EngineUnavailable } from '@/lib/booking/types'
import { accentVars } from '@/components/booking/BookingChrome'
import { StayCalendar } from '@/components/booking/StayCalendar'
import { defaultStay, fetchEngine } from '@/components/booking/engine-client'

const HIDE_GLOBAL_CHROME = `
.mh-splash,[aria-labelledby="cookie-banner-title"],[aria-label^="Instalar Mobius"]{display:none!important}
html,body{background:transparent!important;min-height:0!important}
body::before,body::after{display:none!important}
`

export default function BookingEmbedPage() {
  const { slug } = useParams<{ slug: string }>()
  const { tt, language } = useTheme()
  const rootRef = useRef<HTMLDivElement>(null)
  const [config, setConfig] = useState<EnginePublic | EngineUnavailable | null>(null)
  const [opts, setOpts] = useState({ mode: 'bar', target: '_top', color: '', host: '' })
  const [checkIn, setCheckIn] = useState('')
  const [checkOut, setCheckOut] = useState('')
  const [adults, setAdults] = useState(2)
  const [children, setChildren] = useState(0)
  const [calOpen, setCalOpen] = useState(false)

  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    setOpts({
      mode: p.get('mode') === 'calendar' ? 'calendar' : 'bar',
      target: p.get('target') === '_blank' ? '_blank' : '_top',
      color: /^#?[0-9a-f]{6}$/i.test(p.get('color') ?? '') ? `#${(p.get('color') ?? '').replace('#', '')}` : '',
      host: (p.get('embed_host') ?? (document.referrer ? new URL(document.referrer).hostname : '')).slice(0, 120),
    })
    void fetchEngine(slug).then((cfg) => {
      setConfig(cfg)
      if (cfg.ok) {
        const d = defaultStay(cfg.hotel.today)
        setCheckIn(d.checkIn)
        setCheckOut(d.checkOut)
      }
    })
  }, [slug])

  // Altura para o site pai
  useEffect(() => {
    const el = rootRef.current
    if (!el || typeof ResizeObserver === 'undefined' || window.parent === window) return
    const post = () => window.parent.postMessage({ type: 'mobius-book:resize', height: Math.ceil(el.getBoundingClientRect().height) + 4 }, '*')
    const ro = new ResizeObserver(post)
    ro.observe(el)
    post()
    return () => ro.disconnect()
  }, [config, calOpen, opts.mode])

  const engine = config?.ok ? config : null
  const accent = opts.color || safeAccent(engine?.engine.accent_color)
  const publicSlug = engine?.engine.slug ?? slug

  const href = useMemo(() => {
    const p = new URLSearchParams({ utm_source: 'site', utm_medium: 'widget' })
    if (opts.host) p.set('embed_host', opts.host)
    if (checkIn && checkOut) {
      p.set('checkin', checkIn)
      p.set('checkout', checkOut)
    }
    p.set('adults', String(adults))
    p.set('children', String(children))
    return `/book/${encodeURIComponent(publicSlug)}?${p.toString()}`
  }, [publicSlug, opts.host, checkIn, checkOut, adults, children])

  if (config && !config.ok) {
    return (
      <div ref={rootRef} className="p-3">
        <style>{HIDE_GLOBAL_CHROME}</style>
        <p className="rounded-[16px] bg-bone-100 px-4 py-3 text-sm text-ink-500">
          {tt('book.embed.off', 'Reservas online indisponíveis no momento.')}
        </p>
      </div>
    )
  }

  const nights = checkIn && checkOut ? diffDays(checkIn, checkOut) : 0
  const showCalendar = opts.mode === 'calendar' || calOpen

  return (
    <div ref={rootRef} className="p-2" style={accentVars(accent)}>
      <style>{HIDE_GLOBAL_CHROME}</style>
      <div className="glass-strong liquid-edge rounded-[24px] p-3 sm:p-4">
        {!engine ? (
          <div className="h-12 rounded-full bg-ink-700/5 skeleton-shimmer" />
        ) : (
          <>
            <div className="grid gap-2.5 sm:grid-cols-[1.4fr_1fr_auto] sm:items-center">
              <button
                type="button"
                onClick={() => setCalOpen((v) => !v)}
                aria-expanded={showCalendar}
                className="flex h-12 items-center gap-3 rounded-full border border-bone-200 bg-bone-100 px-4 text-left dark:bg-bone-100/5"
              >
                <CalendarDays size={16} strokeWidth={1.5} className="shrink-0 text-ink-300" />
                <span className="min-w-0 flex-1 truncate font-display text-[15px] text-ink-700">
                  {checkIn ? formatDayMonth(checkIn, language) : '—'} → {checkOut ? formatDayMonth(checkOut, language) : tt('book.search.pickOut', 'saída?')}
                </span>
                {nights > 0 && <span className="mono-label shrink-0">{nights}n</span>}
              </button>
              <div className="flex h-12 items-center justify-between gap-1 rounded-full border border-bone-200 bg-bone-100 px-1.5 dark:bg-bone-100/5">
                <button
                  type="button"
                  onClick={() => (children > 0 ? setChildren(children - 1) : setAdults(Math.max(1, adults - 1)))}
                  aria-label={tt('book.embed.less', 'Menos hóspedes')}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-ink-400 hover:bg-ink-700/5"
                >
                  <Minus size={15} strokeWidth={1.5} />
                </button>
                <span className="inline-flex items-center gap-1.5 text-sm text-ink-700" aria-live="polite">
                  <Users size={14} strokeWidth={1.5} className="text-ink-300" />
                  {adults + children}
                </span>
                <button
                  type="button"
                  onClick={() => setAdults(Math.min(10, adults + 1))}
                  aria-label={tt('book.embed.more', 'Mais hóspedes')}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-ink-400 hover:bg-ink-700/5"
                >
                  <Plus size={15} strokeWidth={1.5} />
                </button>
              </div>
              <a
                href={href}
                target={opts.target}
                rel="noopener"
                className="cc-btn-primary h-12 !px-6 !text-[15px]"
                aria-disabled={!checkOut}
              >
                {tt('book.embed.cta', 'Ver tarifas')}
                <ArrowRight size={16} strokeWidth={1.5} />
              </a>
            </div>
            {showCalendar && (
              <div className="mt-3">
                <StayCalendar
                  slug={slug}
                  today={engine.hotel.today}
                  adults={adults}
                  childrenCount={children}
                  checkIn={checkIn || null}
                  checkOut={checkOut || null}
                  maxNights={engine.engine.max_nights}
                  maxAdvanceDays={engine.engine.max_advance_days}
                  months={1}
                  onChange={(ci, co) => {
                    setCheckIn(ci)
                    setCheckOut(co ?? '')
                    if (co && opts.mode !== 'calendar') setCalOpen(false)
                  }}
                />
              </div>
            )}
            <p className="mono-label mt-2.5 text-center">
              {engine.property.name} · {tt('book.embed.direct', 'melhor tarifa direto com o hotel')}
              {!checkOut && checkIn ? ` · ${tt('book.embed.pickOut', 'escolha a saída')}` : ''}
            </p>
          </>
        )}
      </div>
    </div>
  )
}
