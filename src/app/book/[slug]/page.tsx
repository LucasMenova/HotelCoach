'use client'

/**
 * DOMUS Public Availability — /book/[slug]
 * ─────────────────────────────────────────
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
 */

import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { createClient } from '@supabase/supabase-js'
import { ChevronLeft, ChevronRight, MapPin, BedDouble, AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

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

export default function PublicBookingPage() {
  const params = useParams<{ slug: string }>()
  const slug = params.slug

  const [cursor, setCursor] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [data, setData] = useState<AvailabilityResponse | null>(null)
  const [loading, setLoading] = useState(true)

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

  const goPrev = () => setCursor(new Date(year, month - 1, 1))
  const goNext = () => setCursor(new Date(year, month + 1, 1))

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-cc-surface flex items-center justify-center">
        <div className="text-sm text-ink-400">Carregando disponibilidade…</div>
      </div>
    )
  }

  if (data && (!data.ok || !data.property)) {
    return (
      <div className="min-h-screen bg-cc-surface flex flex-col items-center justify-center p-8 text-center">
        <AlertCircle size={32} strokeWidth={1.5} className="text-status-alert mb-3" />
        <h1 className="font-display text-2xl text-ink-700 mb-1">Hotel não encontrado</h1>
        <p className="text-sm text-ink-400">Verifique o link ou contate o estabelecimento.</p>
      </div>
    )
  }

  const property = data!.property!
  const roomTypes = data!.roomTypes ?? []
  const monthLabel = cursor.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })

  return (
    <div className="min-h-screen bg-cc-surface">
      {/* Header sutil — DOMUS lockup + property name */}
      <header className="border-b border-cc-border bg-bone-50">
        <div className="max-w-5xl mx-auto px-6 py-5 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <span className="domus-seal" style={{ width: 36, height: 36, fontSize: 22 }}>
              D
            </span>
            <div>
              <p className="text-[10px] font-mono text-ink-400 uppercase tracking-wider">Mobius · Hotel</p>
              <h1 className="font-display text-2xl text-ink-700 leading-tight">{property.name}</h1>
              {property.location && (
                <p className="text-xs text-ink-500 inline-flex items-center gap-1 mt-0.5">
                  <MapPin size={11} strokeWidth={1.5} />
                  {property.location}
                </p>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8">
        {/* Month navigator */}
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-display text-xl text-ink-700 capitalize">{monthLabel}</h2>
          <div className="flex items-center gap-1">
            <button
              onClick={goPrev}
              className="p-2 rounded-lg hover:bg-bone-100 text-ink-500 transition"
              aria-label="Mês anterior"
            >
              <ChevronLeft size={16} strokeWidth={1.5} />
            </button>
            <button
              onClick={goNext}
              className="p-2 rounded-lg hover:bg-bone-100 text-ink-500 transition"
              aria-label="Próximo mês"
            >
              <ChevronRight size={16} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {roomTypes.length === 0 ? (
          <div className="card-luxury p-10 text-center">
            <BedDouble size={28} strokeWidth={1.5} className="mx-auto text-ink-300 mb-3" />
            <p className="text-sm text-ink-500">Sem tipos de quarto cadastrados.</p>
          </div>
        ) : (
          <div className="card-luxury overflow-hidden">
            <div className="overflow-x-auto">
              <div style={{ minWidth: `${260 + nDays * 32}px` }}>
                {/* Day header row */}
                <div className="flex border-b border-cc-border sticky top-0 bg-white z-10">
                  <div className="w-[260px] shrink-0 px-4 py-2.5 text-[10px] uppercase tracking-wider text-cc-text-muted">
                    Tipo de quarto
                  </div>
                  <div className="flex-1 flex">
                    {Array.from({ length: nDays }, (_, d) => {
                      const dayDate = new Date(year, month, d + 1)
                      const isWeekend = dayDate.getDay() === 0 || dayDate.getDay() === 6
                      const isToday = d === todayIdx
                      return (
                        <div
                          key={d}
                          className={cn(
                            'flex-1 min-w-[32px] text-center py-2 text-[10px] border-l border-cc-border',
                            isWeekend && 'bg-bone-50',
                            isToday && 'bg-status-attention/15 font-semibold text-ink-700',
                          )}
                        >
                          {d + 1}
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Room type rows */}
                {roomTypes.map(rt => (
                  <div key={rt.id} className="flex border-b border-cc-border last:border-b-0">
                    {/* Room type label */}
                    <div className="w-[260px] shrink-0 px-4 py-3 border-r border-cc-border bg-bone-50/40">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-display text-base text-ink-700 truncate">
                          {rt.name}
                        </span>
                        <span className="text-[10px] font-mono text-ink-400 shrink-0">{rt.code}</span>
                      </div>
                      <p className="text-[10px] text-ink-500 mt-0.5">
                        Até {rt.max_occupancy} hóspedes · {rt.max_adults}A {rt.max_children > 0 && `/ ${rt.max_children}C`}
                      </p>
                      {rt.description && (
                        <p className="text-[11px] text-ink-500 mt-1 line-clamp-2 leading-relaxed">
                          {rt.description}
                        </p>
                      )}
                    </div>
                    {/* Availability cells */}
                    <div className="flex-1 flex">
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
            <div className="flex flex-wrap items-center gap-4 px-4 py-3 border-t border-cc-border bg-bone-50/40 text-[10px] text-ink-500">
              <LegendDot className="bg-sage-200" label="Boa disponibilidade" />
              <LegendDot className="bg-clay-200" label="Limitada" />
              <LegendDot className="bg-bone-300" label="Esgotado" />
              <LegendDot className="bg-ink-300" label="Indisponível" />
            </div>
          </div>
        )}

        {/* Empty months may show no rates at all — explain */}
        {data?.availability && data.availability.length === 0 && (
          <p className="text-[11px] text-ink-400 text-center mt-4 italic">
            Sem tarifas cadastradas para este mês.
          </p>
        )}
      </main>

      <footer className="max-w-5xl mx-auto px-6 py-8 border-t border-cc-border mt-8">
        <p className="text-[10px] text-ink-400 text-center font-mono">
          Mobius Hotel · sistema operacional do hotel
        </p>
      </footer>
    </div>
  )
}

function Cell({ entry, totalRooms }: { entry: AvailEntry | undefined; totalRooms: number }) {
  if (!entry || totalRooms === 0) {
    return (
      <div className="flex-1 min-w-[32px] border-l border-cc-border bg-ink-300/20 min-h-[64px]" />
    )
  }

  const { available, min_price, stop_sell } = entry

  if (stop_sell || available === 0) {
    return (
      <div className="flex-1 min-w-[32px] border-l border-cc-border bg-bone-300/40 min-h-[64px]
                       flex items-center justify-center">
        <span className="text-[9px] font-medium text-ink-400">—</span>
      </div>
    )
  }

  const ratio = available / totalRooms
  const tone =
    ratio >= 0.5 ? 'bg-sage-100 hover:bg-sage-200' :
    ratio > 0    ? 'bg-clay-100 hover:bg-clay-200' :
                   'bg-bone-300/40'

  return (
    <div
      className={cn(
        'flex-1 min-w-[32px] border-l border-cc-border min-h-[64px]',
        'flex flex-col items-center justify-center gap-0.5 transition-colors',
        tone,
      )}
      title={`${available} de ${totalRooms} disponíveis${min_price ? ` · a partir de ${formatBRL(Number(min_price))}` : ''}`}
    >
      {min_price != null && (
        <span className="text-[10px] font-mono text-ink-700 leading-none">
          {formatBRL(Number(min_price))}
        </span>
      )}
      <span className="text-[9px] text-ink-500 leading-none">
        {available}/{totalRooms}
      </span>
    </div>
  )
}

function LegendDot({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('w-3 h-3 rounded-sm', className)} />
      {label}
    </span>
  )
}
