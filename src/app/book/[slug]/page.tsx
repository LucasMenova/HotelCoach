'use client'

/**
 * Mobius Hotel · Motor de reservas direto — /book/[slug]
 * ──────────────────────────────────────────────────────
 * Funil completo, mobile-first: busca (datas com preço por noite, hóspedes,
 * quartos, código promocional) → tarifas por quarto (flexível com café, não
 * reembolsável, só hospedagem, pacotes) → carrinho multi-quarto → hold de
 * inventário → extras + dados + pagamento (sinal ou total, Pix/cartão) →
 * /book/[slug]/manage/[token] (pagamento, confirmação e gestão).
 *
 * `slug` aceita o slug público (booking_engine_settings) ou o property id
 * (links antigos, Google Free Booking Links, MCP). Deep link:
 * ?checkin=AAAA-MM-DD&checkout=…|nights=N&adults=&children=&rooms=&promo=
 * &room_type=<id>&utm_source=…&utm_medium=…&embed_host=…
 *
 * Visual (Design System v3 · vitrine): hero com o nome do hotel e a fita 3D
 * (ou a foto de capa), busca em vidro forte com borda líquida, cartões de
 * acomodação em vidro. Cor de destaque do hotel nos CTAs (accentVars).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  AlertCircle, ArrowRight, BedDouble, CalendarDays, Clock, Coffee, Globe, Loader2, MapPin, Minus, PawPrint, Plus,
  Search, ShoppingBag, Tag, Users, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { MobiusHero } from '@/components/fx/MobiusHero'
import { MobiusMark } from '@/components/brand/MobiusMark'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { addDays, diffDays, formatBRL, formatDayMonth } from '@/lib/booking/format'
import type { Attribution, CartRoom, EnginePublic, EngineUnavailable, Offer, Quote, SearchResult } from '@/lib/booking/types'
import { BookingFooter, BookingNotice, BookingTopbar, accentVars } from '@/components/booking/BookingChrome'
import { StayCalendar } from '@/components/booking/StayCalendar'
import { RoomOffersCard, offerKey } from '@/components/booking/RoomOffers'
import { CheckoutPanel } from '@/components/booking/CheckoutPanel'
import { TurnstileWidget, useTurnstile } from '@/components/booking/Turnstile'
import {
  captureAttribution, defaultStay, errorText, fetchCalendar, fetchEngine, getSessionId, lastBooking, postJson,
  readDeepLink, rememberBooking, searchOffers, track,
} from '@/components/booking/engine-client'

type Stay = { checkIn: string; checkOut: string; adults: number; children: number; rooms: number; promo: string }
type Hold = { token: string; expiresAt: string; quote: Quote }

export default function PublicBookingPage() {
  const params = useParams<{ slug: string }>()
  const slug = params.slug
  const router = useRouter()
  const { theme, tt, language } = useTheme()
  const dark = theme === 'dark'

  const [config, setConfig] = useState<EnginePublic | EngineUnavailable | null>(null)
  const [stay, setStay] = useState<Stay | null>(null)
  const [draft, setDraft] = useState<Stay | null>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [promoOpen, setPromoOpen] = useState(false)
  const [results, setResults] = useState<SearchResult | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [cart, setCart] = useState<CartRoom[]>([])
  const [cartOpen, setCartOpen] = useState(false)
  const [hold, setHold] = useState<Hold | null>(null)
  const [holding, setHolding] = useState(false)
  const [holdError, setHoldError] = useState<string | null>(null)
  const captcha = useTurnstile()
  const [highlight, setHighlight] = useState<string | null>(null)
  const [fromPrice, setFromPrice] = useState<number | null>(null)
  const [savedBooking, setSavedBooking] = useState<{ token: string; code: string } | null>(null)
  const attribution = useRef<Attribution>({})
  const session = useRef<string>('')
  const selectTracked = useRef(false)

  const engine = config?.ok ? config : null

  // 1. Configuração + deep link + atribuição
  useEffect(() => {
    let cancelled = false
    session.current = getSessionId(slug)
    attribution.current = captureAttribution(slug)
    setSavedBooking(lastBooking(slug))
    fetchEngine(slug).then((cfg) => {
      if (cancelled) return
      setConfig(cfg)
      if (!cfg.ok) return
      const link = readDeepLink()
      const def = defaultStay(cfg.hotel.today)
      const initial: Stay = {
        checkIn: link.checkIn && link.checkIn >= cfg.hotel.today ? link.checkIn : def.checkIn,
        checkOut: link.checkIn && link.checkIn >= cfg.hotel.today && link.checkOut ? link.checkOut : def.checkOut,
        adults: link.adults ?? 2,
        children: link.children ?? 0,
        rooms: Math.min(link.rooms ?? 1, cfg.engine.max_rooms),
        promo: link.promo ?? '',
      }
      if (initial.promo) setPromoOpen(true)
      if (link.roomType) setHighlight(link.roomType)
      setStay(initial)
      setDraft(initial)
      if (!cfg.preview) track(slug, 'view', attribution.current)
      fetchCalendar(slug, cfg.hotel.today, addDays(cfg.hotel.today, 60), 1, 0).then((days) => {
        if (cancelled) return
        const prices = days.filter((d) => !d.closed && d.min_price != null).map((d) => Number(d.min_price))
        setFromPrice(prices.length ? Math.min(...prices) : null)
      })
    })
    return () => {
      cancelled = true
    }
  }, [slug])

  // 2. Busca quando a estadia confirmada muda
  const runSearch = useCallback(
    async (s: Stay) => {
      setSearching(true)
      setSearchError(null)
      const res = await searchOffers(slug, {
        checkIn: s.checkIn,
        checkOut: s.checkOut,
        adults: s.adults,
        children: s.children,
        promo: s.promo,
        session: session.current,
      })
      setSearching(false)
      if (res.ok) {
        setResults(res)
      } else {
        setResults(null)
        setSearchError(errorText(res.error, tt, res.value))
      }
    },
    [slug, tt],
  )

  useEffect(() => {
    if (stay && engine) void runSearch(stay)
  }, [stay, engine, runSearch])

  // Rola até o quarto do deep link (MCP / widget) quando os resultados chegam.
  useEffect(() => {
    if (!results || !highlight) return
    const el = document.getElementById(`rt-${highlight}`)
    if (el) {
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    }
  }, [results, highlight])

  const nights = stay ? diffDays(stay.checkIn, stay.checkOut) : 0
  const counts = useMemo(() => {
    const m: Record<string, number> = {}
    for (const c of cart) {
      const k = `${c.room_type_id}|${c.rate_plan_id}|${c.package_id ?? ''}`
      m[k] = (m[k] ?? 0) + 1
    }
    return m
  }, [cart])

  const offerFor = useCallback(
    (c: CartRoom): Offer | undefined =>
      results?.room_types
        .find((t) => t.room_type_id === c.room_type_id)
        ?.offers.find((o) => o.rate_plan_id === c.rate_plan_id && (o.package_id ?? null) === (c.package_id ?? null)),
    [results],
  )

  const cartTotal = cart.reduce((s, c) => s + (offerFor(c)?.total ?? 0), 0)
  const maxRooms = engine?.engine.max_rooms ?? 4

  const addRoom = (rtId: string, o: Offer) => {
    if (!stay || cart.length >= maxRooms) return
    if (!selectTracked.current && engine && !engine.preview) {
      selectTracked.current = true
      track(slug, 'select', attribution.current)
    }
    setCart((prev) => [
      ...prev,
      {
        key: `${rtId}-${Date.now()}-${prev.length}`,
        room_type_id: rtId,
        rate_plan_id: o.rate_plan_id,
        package_id: o.package_id,
        adults: stay.adults,
        children: stay.children,
      },
    ])
  }

  const removeRoom = (rtId: string, o: Offer) => {
    const k = offerKey(rtId, o)
    setCart((prev) => {
      const idx = [...prev].reverse().findIndex((c) => `${c.room_type_id}|${c.rate_plan_id}|${c.package_id ?? ''}` === k)
      if (idx < 0) return prev
      const real = prev.length - 1 - idx
      return prev.filter((_, i) => i !== real)
    })
  }

  const applyDraft = () => {
    if (!draft) return
    setCalendarOpen(false)
    const changedStay =
      !stay || draft.checkIn !== stay.checkIn || draft.checkOut !== stay.checkOut || draft.adults !== stay.adults || draft.children !== stay.children
    if (changedStay) setCart([])
    setStay({ ...draft })
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    document.getElementById('quartos')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  }

  const startCheckout = async () => {
    if (!stay || cart.length === 0 || !engine) return
    if (captcha.enabled && !captcha.token) {
      setHoldError(errorText('captcha_pending', tt))
      return
    }
    const captchaToken = captcha.consume()
    setHolding(true)
    setHoldError(null)
    const res = await postJson<{ hold?: { token: string; expires_at: string }; quote?: Quote; value?: number }>(
      `/api/book/${encodeURIComponent(slug)}/hold`,
      {
        action: 'create',
        session_id: session.current,
        previous_token: hold?.token ?? null,
        check_in: stay.checkIn,
        check_out: stay.checkOut,
        promo_code: stay.promo || null,
        rooms: cart.map((c) => ({
          room_type_id: c.room_type_id,
          rate_plan_id: c.rate_plan_id,
          package_id: c.package_id,
          adults: c.adults,
          children: c.children,
        })),
        attribution: attribution.current,
        captcha_token: captchaToken,
      },
    )
    setHolding(false)
    if (res.ok && res.hold && res.quote) {
      setHold({ token: res.hold.token, expiresAt: res.hold.expires_at, quote: res.quote })
      setCartOpen(false)
      window.scrollTo({ top: 0, behavior: 'auto' })
      return
    }
    setHoldError(errorText(res.error, tt, res.value))
    if (res.error === 'sold_out' && stay) void runSearch(stay)
  }

  const backToRooms = () => {
    const token = hold?.token
    setHold(null)
    if (token) void postJson(`/api/book/${encodeURIComponent(slug)}/hold`, { action: 'release', token })
    if (stay) void runSearch(stay)
  }

  // ─── Estados de página ───────────────────────────────────────────────
  if (!config) return <BookingSkeleton />

  if (!config.ok) {
    const unpublished = config.error === 'not_published'
    return (
      <div style={accentVars(config.engine?.accent_color)}>
        <BookingNotice
          icon={<AlertCircle size={22} strokeWidth={1.5} />}
          kicker={tt('book.kicker', 'Reserva direta')}
          title={
            unpublished
              ? tt('book.unpublished.title', 'Reservas online em breve.')
              : tt('book.notFound.title', 'Hotel não encontrado.')
          }
          description={
            unpublished
              ? [config.property?.name, config.engine?.contact_phone, config.engine?.contact_email].filter(Boolean).join(' · ') ||
                tt('book.unpublished.desc', 'Fale com o hotel para reservar.')
              : tt('book.notFound.desc', 'Confira o link ou fale com o hotel.')
          }
          meta={`link · /book/${slug}`}
        />
      </div>
    )
  }

  const cfg = config
  const e = cfg.engine
  const cover = e.cover_url ?? cfg.property.photo_url
  const typesById = new Map(cfg.room_types.map((rt) => [rt.id, rt]))
  const roomsInHotel = cfg.room_types.reduce((s, rt) => s + rt.rooms, 0)
  const breakfast = cfg.policies.breakfastIncluded === true
  const legal = {
    name: cfg.property.name,
    legalName: cfg.hotel.legal_name,
    cnpj: cfg.hotel.cnpj,
    cadastur: cfg.hotel.cadastur_code,
    address: cfg.hotel.address ?? cfg.property.location,
    phone: e.contact_phone ?? cfg.hotel.phone,
    email: e.contact_email ?? cfg.hotel.email,
  }

  return (
    <div className="relative min-h-screen" style={accentVars(e.accent_color)}>
      <BookingTopbar slug={e.slug} name={cfg.property.name} logoUrl={e.logo_url}>
        {!hold && (
          <a href="#quartos" className="cc-btn-ghost hidden !px-3 !py-1.5 !text-xs sm:inline-flex">
            {tt('book.nav.rooms', 'Acomodações')}
          </a>
        )}
      </BookingTopbar>

      {cfg.preview && (
        <div className="mx-auto mt-4 max-w-6xl px-4 sm:px-6">
          <p className="rounded-[14px] bg-status-attention-soft px-4 py-2.5 text-sm text-status-attention-text">
            {tt('book.preview', 'Pré-visualização: o motor não está publicado. A busca funciona, mas reservas ficam bloqueadas até publicar em Motor de reservas.')}
          </p>
        </div>
      )}

      {hold ? (
        <main className="mx-auto max-w-6xl px-4 pt-8 sm:px-6 lg:pt-12">
          <Reveal className="mb-6">
            <p className="kicker mb-2">{tt('book.checkout.kicker', 'Finalizar reserva')}</p>
            <h1 className="font-display text-[34px] leading-[1.05] tracking-[-0.025em] text-ink-700 sm:text-[44px]">
              {tt('book.checkout.title', 'Quase lá.')}
            </h1>
          </Reveal>
          <CheckoutPanel
            slug={slug}
            config={cfg}
            hold={hold}
            attribution={attribution.current}
            onBack={backToRooms}
            onQuote={(q) => setHold((h) => (h ? { ...h, quote: q } : h))}
            onDone={(token, code) => {
              rememberBooking(e.slug, token, code)
              router.push(`/book/${encodeURIComponent(e.slug)}/manage/${token}?nova=1`)
            }}
          />
        </main>
      ) : (
        <>
          {/* Hero — nome do hotel + fita 3D (ou capa) */}
          <section id="topo" className="relative mx-auto max-w-6xl px-4 pt-10 sm:px-6 lg:pt-16">
            <div className="grid items-center gap-6 lg:grid-cols-[1.1fr_1fr] lg:gap-10">
              <Reveal>
                <p className="kicker mb-4">{tt('book.kicker', 'Reserva direta')}</p>
                <h1 className="font-display text-[40px] leading-[1.02] tracking-[-0.03em] text-ink-700 sm:text-[52px] lg:text-[64px]">
                  {cfg.property.name}
                </h1>
                {cfg.property.location && (
                  <p className="mt-4 inline-flex items-center gap-1.5 text-sm text-ink-400">
                    <MapPin size={14} strokeWidth={1.5} />
                    {cfg.property.location}
                  </p>
                )}
                <p className="mt-5 max-w-md text-[15px] leading-relaxed text-ink-400">
                  {e.headline ?? tt('book.hero.lead', 'Tarifa direta com o hotel, sem intermediários.')}
                </p>
                <dl className="mt-8 grid max-w-lg grid-cols-3 gap-2.5 sm:gap-3">
                  <HeroStat label={tt('book.hero.rooms', 'Quartos')} value={<CountUp value={roomsInHotel} />} />
                  <HeroStat label={tt('book.hero.types', 'Acomodações')} value={<CountUp value={cfg.room_types.length} />} />
                  <HeroStat
                    label={tt('book.hero.from', 'A partir de')}
                    value={fromPrice != null ? <CountUp value={fromPrice} format={(n) => formatBRL(Math.round(n), 0)} /> : '—'}
                  />
                </dl>
                <p className="mono-label mt-3">{tt('book.hero.fromMeta', 'por noite · taxas inclusas · próximos 60 dias')}</p>
              </Reveal>

              <Reveal delay={0.1}>
                {cover ? (
                  <div
                    className="relative h-[260px] w-full overflow-hidden rounded-[28px] bg-ink-700 bg-cover bg-center shadow-glass-lg sm:h-[340px] lg:h-[440px]"
                    style={{ backgroundImage: `url(${JSON.stringify(cover)})` }}
                    role="img"
                    aria-label={tt('book.hero.photo', 'Foto de {n}').replace('{n}', cfg.property.name)}
                  >
                    <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-ink-900/70 via-ink-900/20 to-transparent" />
                    <MobiusHero dark className="absolute inset-0" />
                  </div>
                ) : (
                  <div className="relative h-[240px] w-full sm:h-[320px] lg:h-[440px]">
                    <div aria-hidden className="absolute inset-[14%] rounded-full bg-sage-300/25 blur-3xl" />
                    <MobiusHero dark={dark} className="absolute inset-0" />
                  </div>
                )}
              </Reveal>
            </div>
          </section>

          {/* Busca */}
          {draft && (
            <section className="relative z-10 mx-auto mt-6 max-w-6xl px-4 sm:px-6 lg:-mt-6">
              <Reveal delay={0.2}>
                <div className="glass-strong liquid-edge rounded-[28px] p-4 sm:p-5">
                  <div className="grid gap-3 md:grid-cols-[1.5fr_1.1fr_auto] md:items-end">
                    <div>
                      <p className="cc-label" id="book-dates">{tt('book.search.dates', 'Datas')}</p>
                      <button
                        type="button"
                        aria-labelledby="book-dates"
                        aria-expanded={calendarOpen}
                        onClick={() => setCalendarOpen((v) => !v)}
                        className="flex h-12 w-full items-center gap-3 rounded-full border border-bone-200 bg-bone-100 px-4 text-left transition-colors duration-mh-fast hover:border-ink-300/40 dark:bg-bone-100/5"
                      >
                        <CalendarDays size={16} strokeWidth={1.5} className="shrink-0 text-ink-300" />
                        <span className="min-w-0 flex-1 truncate font-display text-[16px] text-ink-700">
                          {formatDayMonth(draft.checkIn, language)}
                          <span className="px-2 text-ink-300">→</span>
                          {draft.checkOut ? formatDayMonth(draft.checkOut, language) : tt('book.search.pickOut', 'saída?')}
                        </span>
                        {draft.checkOut && (
                          <span className="mono-label shrink-0">
                            {diffDays(draft.checkIn, draft.checkOut)}{' '}
                            {diffDays(draft.checkIn, draft.checkOut) === 1 ? tt('book.night', 'noite') : tt('book.nights', 'noites')}
                          </span>
                        )}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <Stepper
                        label={tt('book.search.adults', 'Adultos')}
                        value={draft.adults}
                        min={1}
                        max={10}
                        onChange={(v) => setDraft({ ...draft, adults: v })}
                      />
                      <Stepper
                        label={tt('book.search.children', 'Crianças')}
                        value={draft.children}
                        min={0}
                        max={8}
                        onChange={(v) => setDraft({ ...draft, children: v })}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={applyDraft}
                      disabled={!draft.checkOut || searching}
                      className="cc-btn-primary h-12 !px-6 !text-[15px]"
                    >
                      {searching ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> : <Search size={16} strokeWidth={1.5} />}
                      {tt('book.search.submit', 'Ver tarifas')}
                    </button>
                  </div>

                  {calendarOpen && (
                    <div className="mt-4 rounded-[22px] border border-bone-200/80 bg-bone-50/60 p-3 sm:p-4 dark:bg-bone-100/[0.03]">
                      <StayCalendar
                        slug={slug}
                        today={cfg.hotel.today}
                        adults={draft.adults}
                        childrenCount={draft.children}
                        checkIn={draft.checkIn}
                        checkOut={draft.checkOut || null}
                        maxNights={e.max_nights}
                        maxAdvanceDays={e.max_advance_days}
                        onChange={(ci, co) => {
                          setDraft({ ...draft, checkIn: ci, checkOut: co ?? '' })
                          if (co) setCalendarOpen(false)
                        }}
                      />
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1">
                    {promoOpen ? (
                      <label className="flex min-w-0 items-center gap-2">
                        <Tag size={14} strokeWidth={1.5} className="shrink-0 text-ink-300" />
                        <span className="sr-only">{tt('book.search.promo', 'Código promocional')}</span>
                        <input
                          className="cc-input !h-9 !w-44 !rounded-full !py-1 uppercase"
                          placeholder={tt('book.search.promoPlaceholder', 'CÓDIGO')}
                          value={draft.promo}
                          maxLength={40}
                          onChange={(ev) => setDraft({ ...draft, promo: ev.target.value.toUpperCase() })}
                          onKeyDown={(ev) => {
                            if (ev.key === 'Enter') applyDraft()
                          }}
                        />
                        {draft.promo && (
                          <button
                            type="button"
                            onClick={() => setDraft({ ...draft, promo: '' })}
                            aria-label={tt('book.search.promoClear', 'Limpar código')}
                            className="text-ink-300 hover:text-ink-700"
                          >
                            <X size={14} strokeWidth={1.5} />
                          </button>
                        )}
                      </label>
                    ) : (
                      <button type="button" onClick={() => setPromoOpen(true)} className="cc-btn-ghost !px-2 !py-1 !text-xs">
                        <Tag size={13} strokeWidth={1.5} />
                        {tt('book.search.havePromo', 'Tenho um código promocional')}
                      </button>
                    )}
                    <PromoStatus result={results} />
                  </div>
                </div>
              </Reveal>
            </section>
          )}

          {/* Quartos e tarifas */}
          <section id="quartos" className="mx-auto max-w-6xl scroll-mt-20 px-4 pt-14 sm:px-6 lg:pt-20">
            <Reveal className="mb-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="kicker mb-2">{tt('book.rooms.kicker', 'Acomodações')}</p>
                <h2 className="font-display text-[28px] leading-tight tracking-[-0.02em] text-ink-700 sm:text-[36px]">
                  {tt('book.rooms.title', 'Escolha seu quarto.')}
                </h2>
              </div>
              {stay && (
                <p className="mono-label">
                  {formatDayMonth(stay.checkIn, language)} → {formatDayMonth(stay.checkOut, language)} · {nights}{' '}
                  {nights === 1 ? tt('book.night', 'noite') : tt('book.nights', 'noites')} · {stay.adults + stay.children}{' '}
                  {stay.adults + stay.children === 1 ? tt('book.guest', 'hóspede') : tt('book.guests', 'hóspedes')}
                </p>
              )}
            </Reveal>

            {searchError ? (
              <div className="card-luxury">
                <EmptyState
                  icon={<CalendarDays size={28} strokeWidth={1.5} />}
                  title={searchError}
                  description={tt('book.rooms.tryDates', 'Ajuste as datas para ver as tarifas.')}
                  action={
                    <button type="button" onClick={() => setCalendarOpen(true)} className="cc-btn-secondary">
                      {tt('book.rooms.changeDates', 'Alterar datas')}
                    </button>
                  }
                />
              </div>
            ) : !results ? (
              <div className="space-y-4" role="status" aria-label={tt('book.rooms.loading', 'Buscando tarifas')}>
                {[0, 1].map((i) => (
                  <div key={i} className="card-luxury grid gap-4 p-4 sm:grid-cols-[0.9fr_1.6fr]">
                    <div className="h-48 rounded-[20px] bg-ink-700/5 skeleton-shimmer" />
                    <div className="space-y-3 p-2">
                      <div className="h-6 w-1/3 rounded-full bg-ink-700/5 skeleton-shimmer" />
                      <div className="h-3 w-2/3 rounded-full bg-ink-700/5 skeleton-shimmer" />
                      <div className="h-16 rounded-[18px] bg-ink-700/5 skeleton-shimmer" />
                      <div className="h-16 rounded-[18px] bg-ink-700/5 skeleton-shimmer" />
                    </div>
                  </div>
                ))}
              </div>
            ) : results.room_types.length === 0 ? (
              <div className="card-luxury">
                <EmptyState
                  icon={<BedDouble size={28} strokeWidth={1.5} />}
                  title={tt('book.rooms.none', 'Nenhum quarto publicado.')}
                  description={tt('book.rooms.noneDesc', 'O hotel ainda não abriu acomodações para reserva direta.')}
                />
              </div>
            ) : (
              <div className={cn('space-y-4 transition-opacity duration-mh-base', searching && 'opacity-60')}>
                {results.room_types.every((t) => !t.offers.some((o) => o.ok)) && (
                  <p className="rounded-[16px] bg-status-attention-soft px-4 py-3 text-sm text-status-attention-text">
                    {tt('book.rooms.allClosed', 'Sem disponibilidade para essas datas. Tente outras noites no calendário.')}
                  </p>
                )}
                {results.room_types.map((t) => {
                  const rt = typesById.get(t.room_type_id)
                  if (!rt) return null
                  return (
                    <RoomOffersCard
                      key={t.room_type_id}
                      rt={rt}
                      offers={t.offers}
                      available={t.available}
                      fits={t.fits}
                      nights={results.nights}
                      counts={counts}
                      cartFull={cart.length >= maxRooms}
                      highlight={highlight === t.room_type_id}
                      onAdd={(o) => addRoom(t.room_type_id, o)}
                      onRemove={(o) => removeRoom(t.room_type_id, o)}
                    />
                  )
                })}
              </div>
            )}
          </section>

          {/* Políticas do hotel */}
          <section className="mx-auto max-w-6xl px-4 pt-16 sm:px-6">
            <Reveal>
              <div className="card-luxury grid gap-6 p-6 sm:grid-cols-2 lg:grid-cols-4">
                <PolicyItem icon={<Clock size={18} strokeWidth={1.5} />} title={tt('book.pol.times', 'Horários')}>
                  {tt('book.pol.timesText', 'Check-in a partir das {in} · check-out até {out}')
                    .replace('{in}', cfg.hotel.check_in_time)
                    .replace('{out}', cfg.hotel.check_out_time)}
                </PolicyItem>
                <PolicyItem icon={<Coffee size={18} strokeWidth={1.5} />} title={tt('book.pol.breakfast', 'Café da manhã')}>
                  {breakfast && cfg.policies.breakfastTimeStart
                    ? `${String(cfg.policies.breakfastTimeStart)}–${String(cfg.policies.breakfastTimeEnd ?? '')}`
                    : tt('book.pol.breakfastText', 'Conforme a tarifa escolhida')}
                </PolicyItem>
                <PolicyItem icon={<PawPrint size={18} strokeWidth={1.5} />} title={tt('book.pol.pets', 'Pets')}>
                  {cfg.policies.petPolicy === 'allowed'
                    ? tt('book.pol.petsYes', 'Aceitos')
                    : cfg.policies.petPolicy === 'on_request'
                      ? tt('book.pol.petsAsk', 'Sob consulta')
                      : tt('book.pol.petsNo', 'Não aceitos')}
                </PolicyItem>
                <PolicyItem icon={<Globe size={18} strokeWidth={1.5} />} title={tt('book.pol.cancel', 'Cancelamento')}>
                  {e.withdrawal_days > 0
                    ? tt('book.pol.cancelText', 'Política em cada tarifa · arrependimento em até {n} dias').replace('{n}', String(e.withdrawal_days))
                    : tt('book.pol.cancelTextPlain', 'Política exibida em cada tarifa')}
                </PolicyItem>
              </div>
            </Reveal>
            {e.about && (
              <Reveal className="mt-10 max-w-2xl">
                <p className="kicker mb-2">{tt('book.about.kicker', 'O hotel')}</p>
                <p className="font-display text-[22px] leading-snug tracking-[-0.01em] text-ink-700">{e.about}</p>
              </Reveal>
            )}
            {savedBooking && (
              <p className="mt-8 text-sm text-ink-400">
                {tt('book.saved', 'Você tem a reserva {c} neste aparelho.').replace('{c}', savedBooking.code)}{' '}
                <a href={`/book/${e.slug}/manage/${savedBooking.token}`} className="text-ink-700 underline underline-offset-2">
                  {tt('book.saved.open', 'Ver reserva')}
                </a>
              </p>
            )}
          </section>

          {/* Carrinho */}
          {cart.length > 0 && (
            <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6">
              <div className="glass-strong liquid-edge mx-auto max-w-3xl rounded-[24px] p-3 sm:p-4">
                {cartOpen && (
                  <ul className="mb-3 max-h-[40vh] space-y-2 overflow-y-auto border-b border-bone-200 px-1 pb-3">
                    {cart.map((c) => {
                      const o = offerFor(c)
                      const rt = typesById.get(c.room_type_id)
                      return (
                        <li key={c.key} className="flex items-center justify-between gap-3 text-sm">
                          <span className="min-w-0">
                            <span className="block truncate text-ink-700">{rt?.name}</span>
                            <span className="block truncate text-[12px] text-ink-400">
                              {o?.package_name ?? o?.rate_plan_name} · {c.adults}A{c.children ? ` ${c.children}C` : ''}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            <span className="tabular-nums text-ink-700">{formatBRL(o?.total ?? 0)}</span>
                            <button
                              type="button"
                              onClick={() => setCart((prev) => prev.filter((x) => x.key !== c.key))}
                              aria-label={tt('book.cart.remove', 'Remover')}
                              className="tap-press flex h-7 w-7 items-center justify-center rounded-full text-ink-400 hover:bg-ink-700/5"
                            >
                              <X size={13} strokeWidth={1.5} />
                            </button>
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                )}
                {captcha.enabled && <TurnstileWidget ref={captcha.ref} action="hold" onToken={captcha.setToken} className="mb-2" />}
                {holdError && (
                  <p className="mb-2 rounded-[12px] bg-status-alert-soft px-3 py-2 text-[13px] text-status-alert-text" role="alert">
                    {holdError}
                  </p>
                )}
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setCartOpen((v) => !v)}
                    aria-expanded={cartOpen}
                    className="flex min-w-0 items-center gap-3 text-left"
                  >
                    <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bone-100 text-ink-600 dark:bg-bone-100/10">
                      <ShoppingBag size={18} strokeWidth={1.5} />
                      <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[color:var(--book-accent)] px-1 text-[11px] font-medium text-[color:var(--color-on-action)]">
                        {cart.length}
                      </span>
                    </span>
                    <span className="min-w-0">
                      <span className="block font-display text-[20px] leading-none tabular-nums text-ink-700">{formatBRL(cartTotal)}</span>
                      <span className="mono-label mt-1 block truncate">
                        {cart.length} {cart.length === 1 ? tt('book.room', 'quarto') : tt('book.roomsWord', 'quartos')} · {nights}{' '}
                        {nights === 1 ? tt('book.night', 'noite') : tt('book.nights', 'noites')} · {tt('book.cart.taxes', 'taxas inclusas')}
                      </span>
                    </span>
                  </button>
                  <button type="button" onClick={startCheckout} disabled={holding || cfg.preview} className="cc-btn-primary h-12 shrink-0 !px-5 !text-[15px]">
                    {holding ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> : null}
                    {tt('book.cart.continue', 'Reservar')}
                    <ArrowRight size={16} strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <BookingFooter legal={legal} />
    </div>
  )
}

function HeroStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="glass-subtle rounded-[16px] px-3 py-3 sm:px-4">
      <dt className="mono-label truncate">{label}</dt>
      <dd className="mt-1 truncate font-display text-[18px] leading-none tabular-nums text-ink-700 sm:text-[24px]">{value}</dd>
    </div>
  )
}

function Stepper({
  label, value, min, max, onChange,
}: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div role="group" aria-label={label}>
      <p className="cc-label">{label}</p>
      <div className="flex h-12 items-center justify-between gap-1 rounded-full border border-bone-200 bg-bone-100 px-1.5 dark:bg-bone-100/5">
        <button
          type="button"
          onClick={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          aria-label={`${label} −`}
          className="tap-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-400 transition-colors duration-mh-fast hover:bg-ink-700/5 hover:text-ink-700 disabled:pointer-events-none disabled:opacity-35 dark:hover:bg-bone-100/10"
        >
          <Minus size={16} strokeWidth={1.5} />
        </button>
        <span className="inline-flex items-center gap-1.5 text-ink-700" aria-live="polite">
          <Users size={14} strokeWidth={1.5} className="text-ink-300" />
          <span className="font-display text-[17px] tabular-nums">{value}</span>
        </span>
        <button
          type="button"
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          aria-label={`${label} +`}
          className="tap-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-400 transition-colors duration-mh-fast hover:bg-ink-700/5 hover:text-ink-700 disabled:pointer-events-none disabled:opacity-35 dark:hover:bg-bone-100/10"
        >
          <Plus size={16} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  )
}

function PromoStatus({ result }: { result: SearchResult | null }) {
  const { tt } = useTheme()
  const p = result?.promo
  if (!p) return null
  if (p.ok && p.kind === 'package') {
    return <span className="mono-label text-sage-700 dark:text-sage-300">{tt('book.promo.package', 'pacote {n} liberado').replace('{n}', p.name ?? p.code)}</span>
  }
  if (p.ok) {
    const v = p.discount_type === 'percent' ? `${Number(p.discount_value)}%` : formatBRL(p.discount_value ?? 0, 0)
    return (
      <span className="mono-label text-sage-700 dark:text-sage-300">
        {tt('book.promo.ok', '{c} · {v} de desconto aplicado nas tarifas elegíveis').replace('{c}', p.code).replace('{v}', v)}
      </span>
    )
  }
  const reason =
    p.reason === 'expired'
      ? tt('book.promo.expired', 'código fora da validade para essa chegada')
      : p.reason === 'min_nights'
        ? tt('book.promo.minNights', 'código exige {n} noites').replace('{n}', String(p.value ?? ''))
        : p.reason === 'usage_limit'
          ? tt('book.promo.used', 'código esgotado')
          : tt('book.promo.invalid', 'código não reconhecido')
  return <span className="mono-label text-status-alert-text">{p.code} · {reason}</span>
}

function PolicyItem({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sage-500/10 text-sage-600">{icon}</span>
      <div>
        <p className="text-sm font-medium text-ink-700">{title}</p>
        <p className="mt-0.5 text-[13px] leading-relaxed text-ink-400">{children}</p>
      </div>
    </div>
  )
}

function BookingSkeleton() {
  return (
    <div role="status" aria-label="Carregando" className="relative min-h-screen">
      <div className="mx-auto max-w-6xl px-4 pt-16 sm:px-6">
        <div className="grid items-center gap-8 lg:grid-cols-[1.1fr_1fr]">
          <div className="space-y-4">
            <div className="h-3 w-28 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="h-12 w-4/5 rounded-[14px] bg-ink-700/5 skeleton-shimmer" />
            <div className="h-3 w-40 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="grid max-w-lg grid-cols-3 gap-3 pt-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-[68px] rounded-[16px] bg-ink-700/5 skeleton-shimmer" />
              ))}
            </div>
          </div>
          <div className="flex h-[240px] items-center justify-center text-ink-700 sm:h-[320px] lg:h-[440px]">
            <MobiusMark size={120} animated className="opacity-80" />
          </div>
        </div>
        <div className="glass-strong mt-6 h-[104px] rounded-[28px]" />
      </div>
    </div>
  )
}
