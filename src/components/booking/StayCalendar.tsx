'use client'

/**
 * Calendário de estadia com preço por noite (booking_calendar): primeiro
 * toque escolhe a chegada, o segundo a saída. Noites esgotadas/fechadas
 * não aceitam chegada; a saída pode cair num dia fechado (é a manhã
 * seguinte à última noite). Dois meses no desktop, um no celular.
 */
import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { addDays, diffDays, parseYmd, toYmd } from '@/lib/booking/format'
import type { CalendarDay } from '@/lib/booking/types'
import { fetchCalendar } from './engine-client'

function compact(n: number): string {
  if (n >= 1000) return `${(n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k`
  return Math.round(n).toLocaleString('pt-BR')
}

export function StayCalendar({
  slug,
  today,
  adults,
  childrenCount,
  checkIn,
  checkOut,
  maxNights,
  maxAdvanceDays,
  onChange,
  months = 2,
}: {
  slug: string
  today: string
  adults: number
  childrenCount: number
  checkIn: string | null
  checkOut: string | null
  maxNights: number
  maxAdvanceDays: number
  onChange: (checkIn: string, checkOut: string | null) => void
  months?: 1 | 2
}) {
  const { tt, language } = useTheme()
  const [cursor, setCursor] = useState(() => {
    const base = parseYmd(checkIn ?? today)
    return new Date(base.getFullYear(), base.getMonth(), 1)
  })
  const [days, setDays] = useState<Record<string, CalendarDay>>({})
  const [loading, setLoading] = useState(false)
  const [hover, setHover] = useState<string | null>(null)

  const firstMonth = cursor
  const lastMonthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + months, 0)
  const from = toYmd(firstMonth)
  const to = toYmd(lastMonthEnd)
  const limit = addDays(today, maxAdvanceDays)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetchCalendar(slug, from < today ? today : from, to, adults, childrenCount).then((list) => {
      if (cancelled) return
      setDays((prev) => {
        const next = { ...prev }
        for (const d of list) next[d.date] = d
        return next
      })
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [slug, from, to, today, adults, childrenCount])

  const canPrev = toYmd(new Date(cursor.getFullYear(), cursor.getMonth(), 0)) >= today
  const canNext = toYmd(new Date(cursor.getFullYear(), cursor.getMonth() + months, 1)) <= limit

  const weekdays = useMemo(() => {
    const base = new Date(2024, 0, 7) // domingo
    return Array.from({ length: 7 }, (_, i) =>
      new Date(base.getFullYear(), base.getMonth(), base.getDate() + i)
        .toLocaleDateString(language, { weekday: 'narrow' }),
    )
  }, [language])

  const selectingOut = !!checkIn && !checkOut
  const rangeEnd = checkOut ?? (selectingOut && hover && hover > checkIn! ? hover : null)

  const pick = (ymd: string) => {
    const info = days[ymd]
    if (selectingOut && checkIn && ymd > checkIn && diffDays(checkIn, ymd) <= maxNights) {
      // saída: as noites intermediárias precisam estar abertas
      for (let d = checkIn; d < ymd; d = addDays(d, 1)) {
        if (days[d]?.closed) {
          onChange(ymd, null)
          return
        }
      }
      onChange(checkIn, ymd)
      return
    }
    if (info?.closed || info?.cta) return
    onChange(ymd, null)
  }

  return (
    <div className="select-none">
      <div className="mb-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
          disabled={!canPrev}
          aria-label={tt('book.cal.prev', 'Mês anterior')}
          className="tap-press flex h-9 w-9 items-center justify-center rounded-full text-ink-400 transition-colors duration-mh-fast hover:bg-ink-700/5 hover:text-ink-700 disabled:pointer-events-none disabled:opacity-30 dark:hover:bg-bone-100/10"
        >
          <ChevronLeft size={16} strokeWidth={1.5} />
        </button>
        <p className="mono-label inline-flex items-center gap-2" aria-live="polite">
          {loading && <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />}
          {selectingOut ? tt('book.cal.pickOut', 'Escolha a saída') : tt('book.cal.pickIn', 'Escolha a chegada')}
        </p>
        <button
          type="button"
          onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
          disabled={!canNext}
          aria-label={tt('book.cal.next', 'Próximo mês')}
          className="tap-press flex h-9 w-9 items-center justify-center rounded-full text-ink-400 transition-colors duration-mh-fast hover:bg-ink-700/5 hover:text-ink-700 disabled:pointer-events-none disabled:opacity-30 dark:hover:bg-bone-100/10"
        >
          <ChevronRight size={16} strokeWidth={1.5} />
        </button>
      </div>

      <div className={cn('grid gap-6', months === 2 && 'md:grid-cols-2')}>
        {Array.from({ length: months }, (_, mi) => {
          const m = new Date(cursor.getFullYear(), cursor.getMonth() + mi, 1)
          const nDays = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()
          const lead = m.getDay()
          const label = m.toLocaleDateString(language, { month: 'long', year: 'numeric' })
          return (
            <div key={mi} className={cn(mi === 1 && 'hidden md:block')}>
              <p className="mb-2 text-center font-display text-[16px] capitalize text-ink-700">{label}</p>
              <div className="grid grid-cols-7 gap-y-1 text-center">
                {weekdays.map((w, i) => (
                  <span key={i} className="pb-1 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-300">
                    {w}
                  </span>
                ))}
                {Array.from({ length: lead }, (_, i) => (
                  <span key={`l${i}`} />
                ))}
                {Array.from({ length: nDays }, (_, di) => {
                  const ymd = toYmd(new Date(m.getFullYear(), m.getMonth(), di + 1))
                  const info = days[ymd]
                  const past = ymd < today || ymd > limit
                  const isIn = ymd === checkIn
                  const isOut = ymd === rangeEnd
                  const inRange = !!checkIn && !!rangeEnd && ymd > checkIn && ymd < rangeEnd
                  const outOk = selectingOut && checkIn && ymd > checkIn && diffDays(checkIn, ymd) <= maxNights
                  const disabled = past || (!outOk && (!info || info.closed || info.cta))
                  return (
                    <button
                      key={ymd}
                      type="button"
                      disabled={disabled}
                      onClick={() => pick(ymd)}
                      onMouseEnter={() => setHover(ymd)}
                      aria-pressed={isIn || isOut}
                      aria-label={`${ymd}${info?.min_price != null ? ` · ${compact(info.min_price)}` : ''}`}
                      className={cn(
                        'relative flex h-12 flex-col items-center justify-center rounded-[12px] text-[13px] transition-colors duration-mh-fast',
                        inRange && 'rounded-none bg-[rgba(var(--book-accent-rgb,191,82,22),0.10)]',
                        (isIn || isOut) && 'bg-[color:var(--book-accent,#BF5216)] text-[color:var(--color-on-action,#fff)]',
                        !isIn && !isOut && !disabled && 'text-ink-700 hover:bg-ink-700/5 dark:hover:bg-bone-100/10',
                        disabled && 'cursor-not-allowed text-ink-300/70',
                      )}
                    >
                      <span className={cn('font-medium tabular-nums', disabled && info?.closed && !past && 'line-through')}>{di + 1}</span>
                      {!past && info?.min_price != null && !info.closed && (
                        <span
                          className={cn(
                            'font-mono text-[9px] leading-none',
                            isIn || isOut ? 'opacity-90' : 'text-ink-400',
                          )}
                        >
                          {compact(info.min_price)}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      <p className="mono-label mt-3 text-center">
        {tt('book.cal.legend', 'valores em R$ · menor tarifa por noite com taxas')}
      </p>
    </div>
  )
}
