'use client'

/**
 * Mobius Hotel · Motor de reservas público — /book/[slug]
 * ───────────────────────────────────────────────────────
 * Página pública (sem auth) que mostra disponibilidade dos próximos
 * 60 dias por room_type. Pode ser embedada como widget em sites
 * parceiros, indexada por search engines, ou usada como motor de
 * reservas standalone.
 *
 * Hoje é READ-ONLY: o usuário vê preço mínimo e disponibilidade,
 * mas não há botão de "reservar agora" — isso fica pra Sprint
 * Booking Engine futuro. Já alimenta a confiança visual.
 *
 * `slug` é o property.id por enquanto. Migration futura pode
 * adicionar uma coluna `slug` text unique pra URLs amigáveis tipo
 * /book/hotel-boutique-demo em vez de /book/hc-demo-01.
 *
 * Visual (Design System v3 · vitrine): hero com a fita 3D ao lado do nome
 * do hotel, widget de busca em vidro forte com borda líquida (mês +
 * hóspedes, filtro só de exibição), cards de acomodação em vidro e o
 * calendário de disponibilidade com a coluna de nomes fixa na rolagem
 * horizontal (celular).
 */

import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { createClient } from '@supabase/supabase-js'
import {
  ChevronLeft, ChevronRight, MapPin, BedDouble, AlertCircle, Users, Minus, Plus,
  ArrowRight, CalendarDays, Loader2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { MobiusHero } from '@/components/fx/MobiusHero'
import { MobiusMark } from '@/components/brand/MobiusMark'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { Logo } from '@/components/layout/Logo'

// Cliente público anon — não precisa do AuthContext nem useAuth.
const supabasePublic = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  { auth: { persistSession: false } },
)

type Property = {
  id: string
  name: string
  location: string
  photoUrl?: string | null
}

type RoomType = {
  id: string
  code: string
  name: string
  description?: string | null
  max_occupancy: number
  max_adults: number
  max_children: number
  default_price?: number | null
}

type AvailEntry = {
  date: string
  room_type_id: string
  total_rooms: number
  available: number
  min_price: number | null
  stop_sell: boolean
}

type AvailabilityResponse = {
  ok: boolean
  property?: Property
  roomTypes?: RoomType[]
  availability?: AvailEntry[]
  error?: string
}

function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

function formatBRL(n: number): string {
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 0 })
}

/** Preço curto pra célula do calendário: 480 · 1,3k (o R$ fica na legenda). */
function formatCompact(n: number): string {
  if (n >= 1000) return `${(n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k`
  return Math.round(n).toLocaleString('pt-BR')
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

const WEEKDAY_INITIALS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']

type TypeStat = { minPrice: number | null; openNights: number }

export default function PublicBookingPage() {
  const params = useParams<{ slug: string }>()
  const slug = params.slug
  const { theme } = useTheme()
  const dark = theme === 'dark'

  const [cursor, setCursor] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [data, setData] = useState<AvailabilityResponse | null>(null)
  const [loading, setLoading] = useState(true)
  // Filtro de exibição do widget (não vai pro RPC)
  const [guests, setGuests] = useState(1)

  const year = cursor.getFullYear()
  const month = cursor.getMonth()
  const nDays = daysInMonth(year, month)
  const firstDay = useMemo(() => new Date(year, month, 1), [year, month])
  const lastDay = useMemo(() => new Date(year, month, nDays), [year, month, nDays])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    supabasePublic.rpc('public_availability', {
      p_property_id: slug,
      p_date_start: toYmd(firstDay),
      p_date_end: toYmd(lastDay),
    }).then(({ data, error }) => {
      if (cancelled) return
      if (error) {
        setData({ ok: false, error: error.message })
      } else {
        setData(data as AvailabilityResponse)
      }
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [slug, firstDay, lastDay])

  // Bucketize availability by (type, date)
  const availByKey = useMemo(() => {
    const m = new Map<string, AvailEntry>()
    if (data?.availability) {
      for (const a of data.availability) {
        m.set(`${a.room_type_id}__${a.date}`, a)
      }
    }
    return m
  }, [data])

  const todayIdx = useMemo(() => {
    const today = new Date()
    if (today.getFullYear() !== year || today.getMonth() !== month) return -1
    return today.getDate() - 1
  }, [year, month])

  const todayYmd = toYmd(new Date())

  const maxGuests = useMemo(() => {
    const occ = (data?.roomTypes ?? []).map(rt => rt.max_occupancy || 0)
    return Math.max(1, ...occ)
  }, [data])

  const visibleTypes = useMemo(
    () => (data?.roomTypes ?? []).filter(rt => !rt.max_occupancy || rt.max_occupancy >= guests),
    [data, guests],
  )

  // Derivados de exibição: menor tarifa e noites livres (de hoje em diante)
  const stats = useMemo(() => {
    const visibleIds = new Set(visibleTypes.map(rt => rt.id))
    const perType = new Map<string, TypeStat>()
    const openDates = new Set<string>()
    let minPrice: number | null = null
    for (const a of data?.availability ?? []) {
      if (!visibleIds.has(a.room_type_id)) continue
      if (a.date < todayYmd || a.stop_sell || a.available <= 0) continue
      openDates.add(a.date)
      const cur = perType.get(a.room_type_id) ?? { minPrice: null, openNights: 0 }
      cur.openNights += 1
      if (a.min_price != null) {
        const p = Number(a.min_price)
        cur.minPrice = cur.minPrice == null ? p : Math.min(cur.minPrice, p)
        minPrice = minPrice == null ? p : Math.min(minPrice, p)
      }
      perType.set(a.room_type_id, cur)
    }
    return { perType, openNights: openDates.size, minPrice }
  }, [data, visibleTypes, todayYmd])

  const goPrev = () => setCursor(new Date(year, month - 1, 1))
  const goNext = () => setCursor(new Date(year, month + 1, 1))

  const scrollToAvailability = () => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    document.getElementById('disponibilidade')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  }

  if (loading && !data) {
    return <BookingSkeleton />
  }

  if (data && (!data.ok || !data.property)) {
    return (
      <div className="relative min-h-screen flex flex-col items-center justify-center gap-10 p-6">
        <Reveal className="w-full max-w-md">
          <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center">
            <span className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-status-alert-soft ring-1 ring-inset ring-status-alert-border">
              <AlertCircle size={22} strokeWidth={1.5} className="text-status-alert-text" />
            </span>
            <p className="kicker mb-2">Reserva direta</p>
            <h1 className="font-display text-[30px] leading-tight tracking-[-0.02em] text-ink-700">Hotel não encontrado.</h1>
            <p className="mt-2 text-sm text-ink-400">Confira o link ou fale com o hotel.</p>
            <p className="mono-label mt-5 break-all">link · /book/{slug}</p>
          </div>
        </Reveal>
        <PoweredBy />
      </div>
    )
  }

  const property = data!.property!
  const roomTypes = data!.roomTypes ?? []
  const monthLabel = capitalize(cursor.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }))
  const monthShort = cursor.toLocaleDateString('pt-BR', { month: 'long' })
  const initial = property.name.trim().charAt(0).toUpperCase() || 'H'

  return (
    <div className="relative min-h-screen">
      {/* Topbar de vidro */}
      <header className="mh-topbar sticky top-0 z-30">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <a href="#topo" className="flex min-w-0 items-center gap-3">
            <span className="mh-seal" style={{ width: 32, height: 32, fontSize: 16 }} aria-hidden>
              {initial}
            </span>
            <span className="truncate font-display text-[17px] text-ink-700">{property.name}</span>
          </a>
          <nav className="flex shrink-0 items-center gap-1" aria-label="Seções">
            <a href="#quartos" className="cc-btn-ghost hidden !px-3 !py-1.5 !text-xs sm:inline-flex">Acomodações</a>
            <a href="#disponibilidade" className="cc-btn-ghost !px-3 !py-1.5 !text-xs">Disponibilidade</a>
          </nav>
        </div>
      </header>

      {/* Hero — nome do hotel + fita 3D */}
      <section id="topo" className="relative mx-auto max-w-6xl px-4 pt-10 sm:px-6 lg:pt-16">
        <div className="grid items-center gap-6 lg:grid-cols-[1.1fr_1fr] lg:gap-10">
          <Reveal>
            <p className="kicker mb-4">Reserva direta</p>
            <h1 className="font-display text-[40px] leading-[1.02] tracking-[-0.03em] text-ink-700 sm:text-[52px] lg:text-[64px]">
              {property.name}
            </h1>
            {property.location && (
              <p className="mt-4 inline-flex items-center gap-1.5 text-sm text-ink-400">
                <MapPin size={14} strokeWidth={1.5} />
                {property.location}
              </p>
            )}
            <p className="mt-5 max-w-md text-[15px] leading-relaxed text-ink-400">
              Escolha a acomodação e veja as noites livres. Tarifa direta com o hotel.
            </p>

            <dl className="mt-8 grid max-w-lg grid-cols-3 gap-2.5 sm:gap-3">
              <HeroStat label="Acomodações" value={<CountUp value={visibleTypes.length} />} />
              <HeroStat label="Noites livres" value={<CountUp value={stats.openNights} />} />
              <HeroStat
                label="A partir de"
                value={stats.minPrice != null ? <CountUp value={stats.minPrice} format={(n) => formatBRL(Math.round(n))} /> : '—'}
              />
            </dl>
            <p className="mono-label mt-3">{monthShort} · de hoje em diante</p>
          </Reveal>

          <Reveal delay={0.1}>
            {property.photoUrl ? (
              <div
                className="relative h-[260px] w-full overflow-hidden rounded-[28px] bg-ink-700 bg-cover bg-center shadow-glass-lg sm:h-[340px] lg:h-[440px]"
                style={{ backgroundImage: `url(${JSON.stringify(property.photoUrl)})` }}
                role="img"
                aria-label={`Foto de ${property.name}`}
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

      {/* Widget de busca */}
      <section className="relative z-10 mx-auto mt-6 max-w-6xl px-4 sm:px-6 lg:-mt-6">
        <Reveal delay={0.2}>
          <div className="glass-strong liquid-edge rounded-[28px] p-4 sm:p-5">
            <div className="grid gap-4 md:grid-cols-[1.4fr_1fr_auto] md:items-end">
              <div role="group" aria-labelledby="book-period">
                <p id="book-period" className="cc-label">Período</p>
                <div className="flex h-12 items-center justify-between gap-2 rounded-full border border-bone-200 bg-bone-100 px-1.5">
                  <PillButton onClick={goPrev} label="Mês anterior">
                    <ChevronLeft size={16} strokeWidth={1.5} />
                  </PillButton>
                  <span className="inline-flex min-w-0 items-center gap-2 font-display text-[17px] text-ink-700">
                    {loading ? (
                      <Loader2 size={15} strokeWidth={1.5} className="shrink-0 animate-spin text-ink-300" />
                    ) : (
                      <CalendarDays size={15} strokeWidth={1.5} className="shrink-0 text-ink-300" />
                    )}
                    <span className="truncate">{monthLabel}</span>
                  </span>
                  <PillButton onClick={goNext} label="Próximo mês">
                    <ChevronRight size={16} strokeWidth={1.5} />
                  </PillButton>
                </div>
              </div>

              <div role="group" aria-labelledby="book-guests">
                <p id="book-guests" className="cc-label">Hóspedes</p>
                <div className="flex h-12 items-center justify-between gap-2 rounded-full border border-bone-200 bg-bone-100 px-1.5">
                  <PillButton onClick={() => setGuests(g => Math.max(1, g - 1))} label="Menos hóspedes" disabled={guests <= 1}>
                    <Minus size={16} strokeWidth={1.5} />
                  </PillButton>
                  <span className="inline-flex items-center gap-2 text-sm text-ink-700" aria-live="polite">
                    <Users size={15} strokeWidth={1.5} className="text-ink-300" />
                    <span className="font-display text-[17px] tabular-nums">{guests}</span>
                    {guests === 1 ? 'hóspede' : 'hóspedes'}
                  </span>
                  <PillButton
                    onClick={() => setGuests(g => Math.min(maxGuests, g + 1))}
                    label="Mais hóspedes"
                    disabled={guests >= maxGuests}
                  >
                    <Plus size={16} strokeWidth={1.5} />
                  </PillButton>
                </div>
              </div>

              <button type="button" onClick={scrollToAvailability} className="cc-btn-primary h-12 !px-6 !text-[15px]">
                Ver disponibilidade
                <ArrowRight size={16} strokeWidth={1.5} />
              </button>
            </div>
            <p className="mono-label mt-4 px-1">
              {visibleTypes.length} de {roomTypes.length} acomodações · {stats.openNights} noites livres em {monthShort}
            </p>
          </div>
        </Reveal>
      </section>

      {/* Acomodações */}
      <section id="quartos" className="mx-auto max-w-6xl scroll-mt-20 px-4 pt-16 sm:px-6 lg:pt-20">
        <Reveal className="mb-6 flex items-end justify-between gap-4">
          <div>
            <p className="kicker mb-2">Acomodações</p>
            <h2 className="font-display text-[28px] leading-tight tracking-[-0.02em] text-ink-700 sm:text-[36px]">
              Escolha seu quarto.
            </h2>
          </div>
          <p className="mono-label hidden sm:block">{visibleTypes.length} de {roomTypes.length}</p>
        </Reveal>

        {roomTypes.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<BedDouble size={28} strokeWidth={1.5} />}
              title="Nenhum quarto publicado."
              description="O hotel ainda não abriu acomodações para reserva direta."
            />
          </div>
        ) : visibleTypes.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              title={`Nada para ${guests} hóspedes.`}
              description="Reduza o número de hóspedes para ver mais opções."
              action={
                <button type="button" onClick={() => setGuests(1)} className="cc-btn-secondary">
                  Limpar filtro
                </button>
              }
            />
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleTypes.map(rt => (
              <RoomCard key={rt.id} rt={rt} stat={stats.perType.get(rt.id)} monthShort={monthShort} />
            ))}
          </div>
        )}
      </section>

      {/* Disponibilidade */}
      <section id="disponibilidade" className="mx-auto max-w-6xl scroll-mt-20 px-4 pt-16 sm:px-6 lg:pt-20">
        <Reveal className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="kicker mb-2">Disponibilidade</p>
            <h2 className="font-display text-[28px] leading-tight tracking-[-0.02em] text-ink-700 sm:text-[36px]">
              {monthLabel}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {loading && <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-ink-300" aria-label="Atualizando" />}
            <button type="button" onClick={goPrev} className="cc-btn-secondary !h-10 !w-10 !p-0" aria-label="Mês anterior">
              <ChevronLeft size={16} strokeWidth={1.5} />
            </button>
            <button type="button" onClick={goNext} className="cc-btn-secondary !h-10 !w-10 !p-0" aria-label="Próximo mês">
              <ChevronRight size={16} strokeWidth={1.5} />
            </button>
          </div>
        </Reveal>

        {visibleTypes.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              title="Sem calendário para mostrar."
              meta={roomTypes.length === 0 ? 'nenhuma acomodação publicada' : `filtro · ${guests} hóspedes`}
            />
          </div>
        ) : (
          <div className={cn('card-luxury overflow-hidden transition-opacity duration-mh-base', loading && 'opacity-60')}>
            <div className="overflow-x-auto">
              <div style={{ minWidth: `${220 + nDays * 40}px` }}>
                {/* Day header row */}
                <div className="flex border-b border-bone-200">
                  <div className="sticky left-0 z-10 flex w-[148px] shrink-0 items-end border-r border-bone-200 bg-[color:var(--glass-bg-strong)] px-4 py-2.5 sm:w-[220px]">
                    <span className="mono-label">Acomodação</span>
                  </div>
                  <div className="flex flex-1">
                    {Array.from({ length: nDays }, (_, d) => {
                      const dayDate = new Date(year, month, d + 1)
                      const isWeekend = dayDate.getDay() === 0 || dayDate.getDay() === 6
                      const isToday = d === todayIdx
                      return (
                        <div
                          key={d}
                          className={cn(
                            'min-w-[40px] flex-1 border-l border-bone-200 py-2 text-center',
                            isWeekend && 'bg-ink-700/[0.03] dark:bg-bone-100/[0.04]',
                            isToday && 'bg-clay-400/10',
                          )}
                        >
                          <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-ink-300">
                            {WEEKDAY_INITIALS[dayDate.getDay()]}
                          </div>
                          <div className={cn('mt-0.5 font-mono text-[11px]', isToday ? 'font-semibold text-clay-500' : 'text-ink-700')}>
                            {d + 1}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Room type rows */}
                {visibleTypes.map(rt => (
                  <div
                    key={rt.id}
                    id={`rt-${rt.id}`}
                    className="flex scroll-mt-28 border-b border-bone-200 transition-colors duration-mh-base last:border-b-0 target:bg-sage-500/[0.06]"
                  >
                    <div className="sticky left-0 z-10 w-[148px] shrink-0 border-r border-bone-200 bg-[color:var(--glass-bg-strong)] px-4 py-3 sm:w-[220px]">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-display text-[15px] text-ink-700">{rt.name}</span>
                        <span className="hidden shrink-0 font-mono text-[10px] text-ink-300 sm:inline">{rt.code}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-ink-400">
                        Até {rt.max_occupancy} · {rt.max_adults}A{rt.max_children > 0 && ` / ${rt.max_children}C`}
                      </p>
                    </div>
                    <div className="flex flex-1">
                      {Array.from({ length: nDays }, (_, d) => {
                        const ymd = toYmd(new Date(year, month, d + 1))
                        const entry = availByKey.get(`${rt.id}__${ymd}`)
                        return (
                          <Cell
                            key={d}
                            entry={entry}
                            totalRooms={entry?.total_rooms ?? 0}
                          />
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Legend */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-bone-200 px-4 py-3 text-[11px] text-ink-400">
              <LegendDot className="bg-sage-500/25" label="Boa disponibilidade" />
              <LegendDot className="bg-clay-400/25" label="Limitada" />
              <LegendDot className="bg-ink-700/10 dark:bg-bone-100/15" label="Esgotado" />
              <LegendDot className="bg-ink-300/15" label="Indisponível" />
              <span className="mono-label sm:ml-auto">valores em R$ · por noite</span>
            </div>
          </div>
        )}

        {/* Empty months may show no rates at all — explain */}
        {data?.availability && data.availability.length === 0 && (
          <p className="mono-label mt-4 text-center">Sem tarifas cadastradas para este mês.</p>
        )}
      </section>

      <footer className="mx-auto mt-20 max-w-6xl px-4 pb-10 sm:px-6">
        <div className="cc-rule mb-6" />
        <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
          <p className="mono-label">{property.name} · reserva direta</p>
          <PoweredBy />
        </div>
      </footer>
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

function PillButton({
  onClick, label, disabled, children,
}: { onClick: () => void; label: string; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="tap-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-400 transition-colors duration-mh-fast hover:bg-ink-700/5 hover:text-ink-700 disabled:pointer-events-none disabled:opacity-35 dark:hover:bg-bone-100/10"
    >
      {children}
    </button>
  )
}

function RoomCard({ rt, stat, monthShort }: { rt: RoomType; stat: TypeStat | undefined; monthShort: string }) {
  const price = stat?.minPrice ?? null
  const nights = stat?.openNights ?? 0
  return (
    <article className="card-luxury hover-lift group flex flex-col p-6">
      <div className="flex items-start justify-between gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-sage-500/10 text-sage-600 transition-colors duration-mh-base group-hover:bg-sage-500/15">
          <BedDouble size={18} strokeWidth={1.5} />
        </span>
        <span className="mono-label">{rt.code}</span>
      </div>

      <h3 className="mt-5 font-display text-[22px] leading-tight tracking-[-0.015em] text-ink-700">{rt.name}</h3>
      {rt.description && (
        <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-ink-400">{rt.description}</p>
      )}

      <div className="mt-4 flex flex-wrap gap-1.5">
        <span className="cc-badge-meta">
          <Users size={12} strokeWidth={1.5} />
          Até {rt.max_occupancy}
        </span>
        <span className="cc-badge-meta">{rt.max_adults} {rt.max_adults === 1 ? 'adulto' : 'adultos'}</span>
        {rt.max_children > 0 && (
          <span className="cc-badge-meta">{rt.max_children} {rt.max_children === 1 ? 'criança' : 'crianças'}</span>
        )}
      </div>

      <div className="mt-auto pt-6">
        <div className="flex items-end justify-between gap-3 border-t border-bone-200 pt-5">
          <div className="min-w-0">
            <p className="mono-label">{price != null ? 'a partir de' : 'tarifa'}</p>
            <p className="mt-1.5 font-display text-[26px] leading-none tabular-nums text-ink-700">
              {price != null ? formatBRL(price) : '—'}
            </p>
            <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-ink-400">
              <span className={cn('h-1.5 w-1.5 rounded-full', nights > 0 ? 'status-dot-green' : 'bg-ink-300')} />
              {nights > 0
                ? `${nights} ${nights === 1 ? 'noite livre' : 'noites livres'} em ${monthShort}`
                : `Sem vagas em ${monthShort}`}
            </p>
          </div>
          <a href={`#rt-${rt.id}`} className="cc-btn-ghost shrink-0 !px-3 !py-1.5 !text-xs group-hover:text-ink-700">
            Ver datas
            <ArrowRight size={14} strokeWidth={1.5} className="transition-transform duration-mh-fast group-hover:translate-x-0.5" />
          </a>
        </div>
      </div>
    </article>
  )
}

function Cell({ entry, totalRooms }: { entry: AvailEntry | undefined; totalRooms: number }) {
  const base = 'min-w-[40px] min-h-[60px] flex-1 border-l border-bone-200'

  if (!entry || totalRooms === 0) {
    return <div className={cn(base, 'bg-ink-300/10')} />
  }

  const { available, min_price, stop_sell } = entry

  if (stop_sell || available === 0) {
    return (
      <div className={cn(base, 'flex items-center justify-center bg-ink-700/[0.05] dark:bg-bone-100/[0.05]')}>
        <span className="font-mono text-[10px] text-ink-300">—</span>
      </div>
    )
  }

  const ratio = available / totalRooms
  const tone =
    ratio >= 0.5 ? 'bg-sage-500/10 hover:bg-sage-500/20' :
    ratio > 0    ? 'bg-clay-400/10 hover:bg-clay-400/20' :
                   'bg-ink-700/[0.05]'

  return (
    <div
      className={cn(base, 'flex flex-col items-center justify-center gap-1 transition-colors duration-mh-fast', tone)}
      title={`${available} de ${totalRooms} disponíveis${min_price ? ` · a partir de ${formatBRL(Number(min_price))}` : ''}`}
    >
      {min_price != null && (
        <span className="font-mono text-[10px] leading-none text-ink-700">
          {formatCompact(Number(min_price))}
        </span>
      )}
      <span className="font-mono text-[9px] leading-none text-ink-400">
        {available}/{totalRooms}
      </span>
    </div>
  )
}

function LegendDot({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('h-3 w-3 rounded-[4px]', className)} />
      {label}
    </span>
  )
}

function PoweredBy() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="mono-label">Tecnologia</span>
      <Logo size="sm" />
    </span>
  )
}

function BookingSkeleton() {
  return (
    <div role="status" aria-label="Carregando disponibilidade" className="relative min-h-screen">
      <div className="mx-auto max-w-6xl px-4 pt-16 sm:px-6">
        <div className="grid items-center gap-8 lg:grid-cols-[1.1fr_1fr]">
          <div className="space-y-4">
            <div className="h-3 w-28 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="h-12 w-4/5 rounded-[14px] bg-ink-700/5 skeleton-shimmer" />
            <div className="h-3 w-40 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="grid max-w-lg grid-cols-3 gap-3 pt-4">
              {[0, 1, 2].map(i => (
                <div key={i} className="h-[68px] rounded-[16px] bg-ink-700/5 skeleton-shimmer" />
              ))}
            </div>
          </div>
          <div className="flex h-[240px] items-center justify-center text-ink-700 sm:h-[320px] lg:h-[440px]">
            <MobiusMark size={120} animated className="opacity-80" />
          </div>
        </div>
        <div className="glass-strong mt-6 h-[104px] rounded-[28px]" />
        <div className="mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map(i => (
            <div key={i} className="card-luxury space-y-3 p-6">
              <div className="h-10 w-10 rounded-[14px] bg-ink-700/5 skeleton-shimmer" />
              <div className="h-5 w-2/3 rounded-full bg-ink-700/5 skeleton-shimmer" />
              <div className="h-3 w-full rounded-full bg-ink-700/5 skeleton-shimmer" />
              <div className="h-3 w-4/5 rounded-full bg-ink-700/5 skeleton-shimmer" />
            </div>
          ))}
        </div>
        <p className="mono-label mt-8 text-center">Carregando disponibilidade…</p>
      </div>
    </div>
  )
}
