'use client'

/**
 * RoomCalendar — monthly gantt-style timeline for room occupancy.
 *
 * Each row = a room. Each column = a day of the current month.
 * Reservations are drawn as bars spanning check_in → check_out, color-coded
 * by status. Clicking a bar navigates to the reservation detail page.
 *
 * Data loaded from Supabase: reservation_items (filtered to current month)
 * + reservations (for guest name + status).
 *
 * Notes:
 *   · Bars use absolute positioning over a flex row of day cells so they can
 *     span multiple days cleanly without CSS grid quirks.
 *   · Cancelled/no_show reservations are excluded from the timeline — they
 *     no longer hold the room.
 *   · A reservation with no room_id is skipped (not yet assigned) — they'd
 *     show in a separate "unassigned" strip we can add later.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import toast from 'react-hot-toast'
import { useTheme } from '@/contexts/ThemeContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { reservationMapper, reservationItemMapper, hotelGuestMapper } from '@/lib/db-mappers'
import type { Reservation, ReservationItem, Room, HotelGuest } from '@/lib/types'
import { cn } from '@/lib/utils'

type Props = {
  propertyId: string
  rooms: Room[]
}

type Bar = {
  reservationId: string
  roomId: string
  startIdx: number        // day index inside the month (0-based)
  nightsInMonth: number   // visible portion within the current month
  startsBefore: boolean   // reservation started in a previous month
  endsAfter: boolean      // reservation ends after this month
  status: Reservation['status']
  confirmationCode: string
  guestName: string
}

// Local-timezone YMD (avoid toISOString UTC shift at midnight)
function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

// Barras em pílula, cor por status (paleta Möbius / status-*)
function statusColor(status: Reservation['status']): string {
  switch (status) {
    case 'checked_in':  return 'bg-sage-500 text-bone-50 border border-sage-500 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]'
    case 'checked_out': return 'bg-bone-200 text-ink-400 border border-bone-300'
    case 'confirmed':   return 'bg-sage-200 text-sage-700 border border-sage-300/70'
    case 'tentative':   return 'bg-status-attention-soft text-status-attention-text border border-dashed border-status-attention-border'
    default:            return 'bg-bone-200 text-ink-500 border border-bone-300'
  }
}

export function RoomCalendar({ propertyId, rooms }: Props) {
  const { t } = useTheme()
  const { loading: authLoading, currentUser } = useAuth()
  const [cursor, setCursor] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [items, setItems] = useState<ReservationItem[]>([])
  const [guestsById, setGuestsById] = useState<Map<string, HotelGuest>>(new Map())
  const [loading, setLoading] = useState(false)

  const year = cursor.getFullYear()
  const month = cursor.getMonth()   // 0-based
  const nDays = daysInMonth(year, month)

  // First/last of month — use local time so day numbers match the header.
  const firstDay = useMemo(() => new Date(year, month, 1), [year, month])
  const lastDay = useMemo(() => new Date(year, month, nDays), [year, month, nDays])

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoading(true)
    try {

      // reservation_items that overlap this month:
      //   check_in_date <= lastDay AND check_out_date > firstDay
      const { data: itemsData, error: itemsErr } = await supabase
        .from('reservation_items')
        .select('*')
        .eq('property_id', propertyId)
        .lte('check_in_date', toYmd(lastDay))
        .gt('check_out_date', toYmd(firstDay))
      if (itemsErr) { toast.error(itemsErr.message); return }

      const loadedItems = (itemsData ?? []).map(reservationItemMapper.fromDb)
      const resIds = Array.from(new Set(loadedItems.map(i => i.reservationId)))
      if (resIds.length === 0) {
        setItems([]); setReservations([]); setGuestsById(new Map())
        return
      }

      const { data: resData } = await supabase
        .from('reservations').select('*')
        .in('id', resIds)

      const loadedReservations = (resData ?? []).map(reservationMapper.fromDb)

      // Filter out terminal-without-room reservations — they shouldn't hold
      // room capacity on the calendar.
      const active = loadedReservations.filter(r =>
        r.status !== 'cancelled' && r.status !== 'no_show',
      )
      const activeIds = new Set(active.map(r => r.id))

      const visibleItems = loadedItems.filter(
        i => i.roomId && activeIds.has(i.reservationId),
      )

      const guestIds = Array.from(new Set(
        active.map(r => r.primaryGuestId).filter(Boolean) as string[],
      ))
      const newGuestsMap = new Map<string, HotelGuest>()
      if (guestIds.length > 0) {
        const { data: gData } = await supabase
          .from('hotel_guests').select('*')
          .in('id', guestIds)
        for (const g of (gData ?? []).map(hotelGuestMapper.fromDb)) {
          newGuestsMap.set(g.id, g)
        }
      }

      setItems(visibleItems)
      setReservations(active)
      setGuestsById(newGuestsMap)
    } finally {
      setLoading(false)
    }
  }, [propertyId, firstDay, lastDay, authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  const resById = useMemo(() => {
    const m = new Map<string, Reservation>()
    reservations.forEach(r => m.set(r.id, r))
    return m
  }, [reservations])

  // Build bars grouped by roomId. Clip to month boundaries so the bar
  // width math always lands within [0, nDays].
  const barsByRoom = useMemo(() => {
    const map = new Map<string, Bar[]>()
    for (const it of items) {
      if (!it.roomId) continue
      const r = resById.get(it.reservationId)
      if (!r) continue

      const ci = new Date(it.checkInDate.getFullYear(), it.checkInDate.getMonth(), it.checkInDate.getDate())
      const co = new Date(it.checkOutDate.getFullYear(), it.checkOutDate.getMonth(), it.checkOutDate.getDate())

      // Clip: start at max(check_in, firstOfMonth), end at min(check_out, lastOfMonth+1)
      const clampedStart = ci < firstDay ? firstDay : ci
      const dayAfterMonth = new Date(year, month, nDays + 1)
      const clampedEnd = co > dayAfterMonth ? dayAfterMonth : co

      // Diff in days
      const startIdx = Math.floor((clampedStart.getTime() - firstDay.getTime()) / 86_400_000)
      const nightsInMonth = Math.max(1, Math.floor((clampedEnd.getTime() - clampedStart.getTime()) / 86_400_000))

      const bar: Bar = {
        reservationId: r.id,
        roomId: it.roomId,
        startIdx,
        nightsInMonth,
        startsBefore: ci < firstDay,
        endsAfter: co > dayAfterMonth,
        status: r.status,
        confirmationCode: r.confirmationCode,
        guestName: r.primaryGuestId ? (guestsById.get(r.primaryGuestId)?.fullName ?? '—') : '—',
      }
      const list = map.get(it.roomId) ?? []
      list.push(bar)
      map.set(it.roomId, list)
    }
    return map
  }, [items, resById, guestsById, firstDay, year, month, nDays])

  const todayIdx = useMemo(() => {
    const today = new Date()
    if (today.getFullYear() !== year || today.getMonth() !== month) return -1
    return today.getDate() - 1
  }, [year, month])

  const goPrev = () => setCursor(new Date(year, month - 1, 1))
  const goNext = () => setCursor(new Date(year, month + 1, 1))
  const goToday = () => {
    const d = new Date()
    setCursor(new Date(d.getFullYear(), d.getMonth(), 1))
  }

  const monthLabel = cursor.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })

  return (
    <section className="card-luxury overflow-hidden">
      <header className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-bone-200">
        <div className="min-w-0">
          <p className="kicker !text-[10px]">{t('rooms.calendar.title')}</p>
          <div className="flex items-center gap-2 mt-0.5">
            <h2 className="font-display text-[20px] text-ink-700 capitalize leading-tight">
              {monthLabel}
            </h2>
            {loading && <span className="mono-label !text-[10px] animate-pulse">carregando</span>}
          </div>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-full bg-bone-100">
          <button
            onClick={goPrev}
            className="p-1.5 rounded-full hover:bg-sage-500/[0.08] text-ink-500 hover:text-ink-700 transition-colors duration-mh-fast tap-press"
            aria-label={t('rooms.calendar.prev')}
          >
            <ChevronLeft size={16} strokeWidth={1.5} />
          </button>
          <button
            onClick={goToday}
            className="px-3 py-1 text-xs rounded-full text-clay-600 hover:bg-clay-400/[0.1] transition-colors duration-mh-fast tap-press"
          >
            {t('rooms.calendar.today')}
          </button>
          <button
            onClick={goNext}
            className="p-1.5 rounded-full hover:bg-sage-500/[0.08] text-ink-500 hover:text-ink-700 transition-colors duration-mh-fast tap-press"
            aria-label={t('rooms.calendar.next')}
          >
            <ChevronRight size={16} strokeWidth={1.5} />
          </button>
        </div>
      </header>

      <div className="overflow-x-auto">
        {/* Minimum width ensures day columns don't compress too far on mobile */}
        <div style={{ minWidth: `${180 + nDays * 28}px` }}>
          {/* Day header row */}
          <div className="flex border-b border-bone-200 sticky top-0 bg-[color:var(--glass-bg-strong)] z-10">
            <div className="w-[180px] shrink-0 px-4 py-2 flex items-center">
              <span className="kicker !text-[10px]">{t('rooms.number')}</span>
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
                      'flex-1 min-w-[28px] text-center py-2 text-[10.5px] font-mono tabular-nums border-l border-bone-200',
                      isWeekend ? 'bg-sage-500/[0.05] text-ink-400' : 'text-ink-500',
                      isToday && '!text-clay-600 font-semibold shadow-[inset_0_-2px_0_rgba(217,98,28,1)]',
                    )}
                  >
                    {d + 1}
                  </div>
                )
              })}
            </div>
          </div>

          {/* Room rows */}
          {rooms.length === 0 ? (
            <div className="py-12 text-center">
              <span className="font-display text-[18px] text-ink-500">{t('rooms.calendar.empty')}</span>
            </div>
          ) : (
            rooms.map((room) => {
              const bars = barsByRoom.get(room.id) ?? []
              return (
                <div key={room.id} className="flex border-b border-bone-200 last:border-b-0 hover:bg-sage-500/[0.04] transition-colors duration-mh-fast">
                  <div className="w-[180px] shrink-0 px-4 py-3 flex items-center gap-2">
                    <span className="font-mono text-[13px] font-medium text-ink-700 tabular-nums">{room.number}</span>
                    {room.floor && (
                      <span className="mono-label !text-[10px]">
                        · {room.floor}º
                      </span>
                    )}
                  </div>
                  <div className="flex-1 relative">
                    {/* Day background cells for grid reference */}
                    <div className="flex h-full">
                      {Array.from({ length: nDays }, (_, d) => {
                        const dayDate = new Date(year, month, d + 1)
                        const isWeekend = dayDate.getDay() === 0 || dayDate.getDay() === 6
                        const isToday = d === todayIdx
                        return (
                          <div
                            key={d}
                            className={cn(
                              'flex-1 min-w-[28px] border-l border-bone-200',
                              isWeekend && 'bg-sage-500/[0.04]',
                              isToday && 'bg-clay-400/[0.06]',
                            )}
                            style={{ minHeight: '44px' }}
                          />
                        )
                      })}
                    </div>
                    {/* Régua ember de hoje */}
                    {todayIdx >= 0 && (
                      <span
                        className="absolute top-0 bottom-0 w-[2px] -ml-px bg-clay-400/70 pointer-events-none z-[1]"
                        style={{ left: `${((todayIdx + 0.5) / nDays) * 100}%` }}
                        aria-hidden
                      />
                    )}
                    {/* Bars overlay */}
                    {bars.map((bar) => {
                      // Use percentage positioning relative to the flex row width.
                      // startIdx / nDays gives left offset; nightsInMonth / nDays gives width.
                      const leftPct = (bar.startIdx / nDays) * 100
                      const widthPct = (bar.nightsInMonth / nDays) * 100
                      return (
                        <Link
                          key={`${bar.reservationId}-${bar.roomId}`}
                          href={`/manager/reservations/${bar.reservationId}`}
                          className={cn(
                            'absolute top-1.5 bottom-1.5 z-[2] text-[11px] font-medium px-2.5 flex items-center gap-1 overflow-hidden whitespace-nowrap',
                            'rounded-full shadow-cc-xs hover:shadow-cc-md hover:brightness-105 transition-[box-shadow,filter] duration-mh-fast ease-mh',
                            bar.startsBefore && 'rounded-l-md',
                            bar.endsAfter && 'rounded-r-md',
                            statusColor(bar.status),
                          )}
                          style={{
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`,
                          }}
                          title={`${bar.confirmationCode} · ${bar.guestName} · ${bar.status}`}
                        >
                          {bar.startsBefore && <span className="shrink-0">«</span>}
                          <span className="truncate">
                            {bar.confirmationCode} · {bar.guestName}
                          </span>
                          {bar.endsAfter && <span className="shrink-0">»</span>}
                        </Link>
                      )
                    })}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 sm:px-5 py-2.5 text-[11px] border-t border-bone-200 bg-bone-100">
        <LegendDot className="bg-status-attention-soft border border-dashed border-status-attention-border" label={t('res.status.tentative')} />
        <LegendDot className="bg-sage-200 border border-sage-300/70" label={t('res.status.confirmed')} />
        <LegendDot className="bg-sage-500" label={t('res.status.checked_in')} />
        <LegendDot className="bg-bone-200 border border-bone-300" label={t('res.status.checked_out')} />
        <span className="inline-flex items-center gap-1.5 text-ink-500 ml-auto">
          <span className="w-[2px] h-3 rounded-full bg-clay-400" aria-hidden />
          {t('rooms.calendar.today')}
        </span>
      </div>
    </section>
  )
}

function LegendDot({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-ink-500">
      <span className={cn('w-4 h-2.5 rounded-full', className)} />
      {label}
    </span>
  )
}
