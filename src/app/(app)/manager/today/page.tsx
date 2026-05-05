'use client'

/**
 * Hoje view — operational dashboard for today.
 *
 * Three stacked sections:
 *   1. Chegadas hoje (arrivals) — confirmed/tentative with check_in_date = today
 *   2. Em casa (in-house)      — checked_in with check_out_date > today
 *   3. Saídas hoje (departures) — checked_in with check_out_date = today
 *
 * Each row is compact + shows the fastest action (Check-in / Add charge /
 * Check-out). Heavier actions (cancel / move / edit) stay on the detail
 * page — this view is optimized for front-desk speed.
 */
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { LogIn, LogOut, BedDouble, Clock, AlertTriangle, ChevronRight, UserX } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import {
  reservationMapper, reservationItemMapper, roomMapper, hotelGuestMapper,
} from '@/lib/db-mappers'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { emitClientEvent } from '@/lib/client-events'
import type {
  Reservation, ReservationItem, Room, HotelGuest,
} from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'

// Local-timezone-safe YMD
function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function translateRpcError(err: { code?: string; message?: string } | null, t: (k: string) => string): string {
  if (!err) return t('common.error')
  if (err.code === '42883') return t('res.rpcMissing')
  if (err.code === '23P01') return t('res.overbookingBlocked')
  return err.message || t('common.error')
}

type Row = {
  reservation: Reservation
  item: ReservationItem
  guestName: string
  room: Room | null
  isLate?: boolean                  // arrivals: check_in_date < today
  hasUnpaidBalance?: boolean        // departures: folio balance > 0
  balance?: number
}

export default function TodayPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [arrivals, setArrivals] = useState<Row[]>([])
  const [inHouse, setInHouse] = useState<Row[]>([])
  const [departures, setDepartures] = useState<Row[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)

  const today = useMemo(() => toYmd(new Date()), [])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {

    // Puxamos reserva + item num range curto pra evitar trazer tudo.
    // Arrivals: check_in_date <= hoje (inclui atrasos) + status em (tentative, confirmed)
    // Inhouse:  status=checked_in + check_out_date > hoje
    // Departures: status=checked_in + check_out_date = hoje
    const [resRes, itemsRes, roomsRes, guestsRes, foliosRes] = await Promise.all([
      supabase.from('reservations').select('*').eq('property_id', propertyId)
        .lte('check_in_date', today)
        .gte('check_out_date', today)
        .in('status', ['tentative', 'confirmed', 'checked_in']),
      supabase.from('reservation_items').select('*').eq('property_id', propertyId)
        .lte('check_in_date', today)
        .gte('check_out_date', today),
      supabase.from('rooms').select('*').eq('property_id', propertyId).eq('active', true),
      supabase.from('hotel_guests').select('*').eq('property_id', propertyId),
      supabase.from('folios').select('reservation_id, balance, status')
        .eq('property_id', propertyId).eq('status', 'open'),
    ])

    const reservations = (resRes.data ?? []).map(reservationMapper.fromDb)
    const items = (itemsRes.data ?? []).map(reservationItemMapper.fromDb)
    const rooms = (roomsRes.data ?? []).map(roomMapper.fromDb)
    const guests = (guestsRes.data ?? []).map(hotelGuestMapper.fromDb)
    const foliosByRes = new Map<string, { balance: number }>()
    for (const f of foliosRes.data ?? []) {
      foliosByRes.set(f.reservation_id as string, { balance: Number(f.balance ?? 0) })
    }

    const roomById = new Map(rooms.map(r => [r.id, r]))
    const guestById = new Map(guests.map(g => [g.id, g]))
    const resById = new Map(reservations.map(r => [r.id, r]))

    const arr: Row[] = []
    const inh: Row[] = []
    const dep: Row[] = []

    for (const item of items) {
      const r = resById.get(item.reservationId)
      if (!r) continue
      const guestName = r.primaryGuestId
        ? (guestById.get(r.primaryGuestId)?.fullName ?? '—')
        : '—'
      const room = item.roomId ? (roomById.get(item.roomId) ?? null) : null
      const checkInYmd = toYmd(item.checkInDate)
      const checkOutYmd = toYmd(item.checkOutDate)
      const folio = foliosByRes.get(item.reservationId)

      const row: Row = {
        reservation: r, item, guestName, room,
        balance: folio?.balance,
      }

      if (r.status === 'tentative' || r.status === 'confirmed') {
        if (checkInYmd <= today) {
          row.isLate = checkInYmd < today
          arr.push(row)
        }
      } else if (r.status === 'checked_in') {
        if (checkOutYmd === today) {
          row.hasUnpaidBalance = (folio?.balance ?? 0) > 0
          dep.push(row)
        } else if (checkOutYmd > today) {
          inh.push(row)
        }
      }
    }

    // Sorting: arrivals por check_in_date (mais antigos primeiro = mais atrasados),
    // in-house por quarto, departures por quarto.
    arr.sort((a, b) => toYmd(a.item.checkInDate).localeCompare(toYmd(b.item.checkInDate)))
    inh.sort((a, b) => (a.room?.number ?? '').localeCompare(b.room?.number ?? ''))
    dep.sort((a, b) => (a.room?.number ?? '').localeCompare(b.room?.number ?? ''))

    setArrivals(arr)
    setInHouse(inh)
    setDepartures(dep)
    } finally {
      setLoading(false)
    }
  }, [propertyId, today])

  usePageBootstrap(load, setLoading)

  const doCheckIn = async (row: Row) => {
    if (!row.item.roomId) {
      toast.error(t('res.assignRoomFirst')); return
    }
    setBusyId(row.reservation.id)
    const { error } = await supabase.rpc('check_in_reservation', {
      p_reservation_id: row.reservation.id,
    })
    if (error) { toast.error(translateRpcError(error, t)); setBusyId(null); return }
    emitClientEvent({
      type: 'reservation.checked_in',
      entityType: 'reservation', entityId: row.reservation.id, propertyId: propertyId!,
      payload: { roomId: row.item.roomId, actorId: currentUser?.id },
    })
    toast.success(t('res.checkedIn'))
    setBusyId(null)
    await load()
  }

  const doNoShow = async (row: Row) => {
    setBusyId(row.reservation.id)
    const { error, data } = await supabase.rpc('mark_no_show', {
      p_reservation_id: row.reservation.id,
    })
    if (error) { toast.error(translateRpcError(error, t)); setBusyId(null); return }
    const roomReleased = !!(data as { roomReleased?: boolean } | null)?.roomReleased
    emitClientEvent({
      type: 'reservation.no_show',
      entityType: 'reservation', entityId: row.reservation.id, propertyId: propertyId!,
      payload: { actorId: currentUser?.id },
    })
    toast.success(roomReleased
      ? `${t('res.noShowDone')} · ${t('res.roomNowAvailable')}`
      : t('res.noShowDone'))
    setBusyId(null)
    await load()
  }

  // Bulk: marca TODOS os arrivals atrasados como no-show. Sequencial
  // para respeitar a EXCLUDE constraint + ver erros individuais sem
  // abortar o batch.
  const lateArrivals = useMemo(() => arrivals.filter(a => a.isLate), [arrivals])
  const doBulkNoShow = async () => {
    if (lateArrivals.length === 0) return
    const ok = await confirm({
      title: tt('today.bulkNoShowTitle', `Marcar ${lateArrivals.length} ${lateArrivals.length === 1 ? 'chegada atrasada' : 'chegadas atrasadas'} como no-show?`),
      description: tt(
        'today.bulkNoShowDesc',
        'Esta ação libera os quartos pra venda. Cada reserva ficará com status no-show e o folio será fechado.',
      ),
      confirmLabel: tt('today.bulkNoShowAction', 'Marcar como no-show'),
      variant: 'danger',
    })
    if (!ok) return
    setBusyId('bulk')
    let succeeded = 0
    let failed = 0
    for (const row of lateArrivals) {
      const { error } = await supabase.rpc('mark_no_show', {
        p_reservation_id: row.reservation.id,
      })
      if (error) failed++
      else succeeded++
    }
    setBusyId(null)
    if (failed > 0) {
      toast.error(`${failed} ${t('today.bulkFailed')}`)
    }
    if (succeeded > 0) {
      toast.success(`${succeeded} ${t('today.bulkOk')}`)
    }
    await load()
  }

  const doCheckOut = async (row: Row) => {
    setBusyId(row.reservation.id)
    const { error } = await supabase.rpc('check_out_reservation', {
      p_reservation_id: row.reservation.id,
    })
    if (error) {
      if (error.message && /Folio balance/i.test(error.message)) {
        toast.error(t('res.balanceDue'))
      } else {
        toast.error(translateRpcError(error, t))
      }
      setBusyId(null); await load(); return
    }
    emitClientEvent({
      type: 'reservation.checked_out',
      entityType: 'reservation', entityId: row.reservation.id, propertyId: propertyId!,
      payload: { actorId: currentUser?.id },
    })
    toast.success(t('res.checkedOut'))
    setBusyId(null)
    await load()
  }

  return (
    <div className="page-enter">
      <Header title={t('today.title')} />
      <div className="mx-auto max-w-5xl px-6 md:px-10 py-6 space-y-6">
        <div>
          <h1 className="font-display text-3xl text-ink-700">{t('today.title')}</h1>
          <p className="text-sm text-ink-500 mt-1">
            {new Date().toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}
          </p>
        </div>

        {/* Counters */}
        <div className="grid grid-cols-3 gap-3">
          <Counter
            icon={<LogIn size={18} strokeWidth={1.5} />}
            label={t('today.arrivals')}
            value={arrivals.length}
            hint={arrivals.filter(a => a.isLate).length > 0 ? `${arrivals.filter(a => a.isLate).length} ${t('today.late')}` : undefined}
            hintTone="alert"
          />
          <Counter
            icon={<BedDouble size={18} strokeWidth={1.5} />}
            label={t('today.inHouse')}
            value={inHouse.length}
          />
          <Counter
            icon={<LogOut size={18} strokeWidth={1.5} />}
            label={t('today.departures')}
            value={departures.length}
            hint={departures.filter(d => d.hasUnpaidBalance).length > 0 ? `${departures.filter(d => d.hasUnpaidBalance).length} ${t('today.unpaid')}` : undefined}
            hintTone="attention"
          />
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">{t('common.loading')}</div>
        ) : (
          <>
            <Section
              icon={<LogIn size={14} strokeWidth={1.5} />}
              title={t('today.arrivals')}
              count={arrivals.length}
              empty={t('today.emptyArrivals')}
              headerAction={lateArrivals.length > 0 ? (
                <button
                  onClick={doBulkNoShow}
                  disabled={busyId === 'bulk'}
                  className="text-xs text-status-alert hover:underline inline-flex items-center gap-1"
                >
                  <UserX size={12} strokeWidth={1.5} />
                  {busyId === 'bulk'
                    ? t('common.saving')
                    : `${t('today.bulkNoShow')} (${lateArrivals.length})`}
                </button>
              ) : undefined}
            >
              {arrivals.map(row => (
                <Row
                  key={row.reservation.id}
                  row={row}
                  busy={busyId === row.reservation.id}
                  t={t}
                  action={
                    <div className="flex items-center gap-1">
                      {row.isLate && (
                        <button
                          onClick={() => doNoShow(row)}
                          disabled={busyId === row.reservation.id}
                          className="cc-btn-ghost !py-1.5 !text-xs inline-flex items-center gap-1 text-status-alert"
                          title={t('res.doNoShow')}
                        >
                          <UserX size={12} strokeWidth={1.5} />
                          {t('res.doNoShow')}
                        </button>
                      )}
                      <button
                        onClick={() => doCheckIn(row)}
                        disabled={busyId === row.reservation.id || !row.item.roomId}
                        className="cc-btn-primary !py-1.5 !text-xs inline-flex items-center gap-1"
                      >
                        <LogIn size={12} strokeWidth={1.5} />
                        {t('res.doCheckIn')}
                      </button>
                    </div>
                  }
                  badge={row.isLate ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-status-alert-soft text-status-alert">
                      <AlertTriangle size={10} strokeWidth={1.5} />
                      {t('today.late')}
                    </span>
                  ) : null}
                />
              ))}
            </Section>

            <Section
              icon={<BedDouble size={14} strokeWidth={1.5} />}
              title={t('today.inHouse')}
              count={inHouse.length}
              empty={t('today.emptyInHouse')}
            >
              {inHouse.map(row => (
                <Row
                  key={row.reservation.id}
                  row={row}
                  busy={false}
                  t={t}
                  action={
                    <Link
                      href={`/manager/reservations/${row.reservation.id}`}
                      className="cc-btn-ghost !py-1.5 !text-xs inline-flex items-center gap-1"
                    >
                      {t('today.open')}
                      <ChevronRight size={12} strokeWidth={1.5} />
                    </Link>
                  }
                />
              ))}
            </Section>

            <Section
              icon={<LogOut size={14} strokeWidth={1.5} />}
              title={t('today.departures')}
              count={departures.length}
              empty={t('today.emptyDepartures')}
            >
              {departures.map(row => (
                <Row
                  key={row.reservation.id}
                  row={row}
                  busy={busyId === row.reservation.id}
                  t={t}
                  action={
                    <button
                      onClick={() => doCheckOut(row)}
                      disabled={busyId === row.reservation.id}
                      className="cc-btn-primary !py-1.5 !text-xs inline-flex items-center gap-1"
                    >
                      <LogOut size={12} strokeWidth={1.5} />
                      {t('res.doCheckOut')}
                    </button>
                  }
                  badge={row.hasUnpaidBalance ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-status-attention-soft text-status-attention">
                      R$ {row.balance!.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })} {t('today.unpaid')}
                    </span>
                  ) : null}
                />
              ))}
            </Section>
          </>
        )}
      </div>
      <ConfirmHost />
    </div>
  )
}

function Counter({
  icon, label, value, hint, hintTone,
}: {
  icon: React.ReactNode
  label: string
  value: number
  hint?: string
  hintTone?: 'alert' | 'attention'
}) {
  const hintClass = hintTone === 'alert'
    ? 'text-status-alert'
    : hintTone === 'attention'
      ? 'text-status-attention'
      : 'text-ink-400'
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-cc-text-muted">
        {icon}
        <span>{label}</span>
      </div>
      <div className="font-display text-3xl text-ink-700 mt-1">{value}</div>
      {hint && <div className={cn('text-[11px] mt-0.5', hintClass)}>{hint}</div>}
    </div>
  )
}

function Section({
  icon, title, count, empty, children, headerAction,
}: {
  icon: React.ReactNode
  title: string
  count: number
  empty: string
  children: React.ReactNode
  headerAction?: React.ReactNode
}) {
  return (
    <section>
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <span className="text-ink-400">{icon}</span>
          <h2 className="text-[11px] uppercase tracking-wider text-cc-text-muted">
            {title} · {count}
          </h2>
        </div>
        {headerAction}
      </div>
      {count === 0 ? (
        <div className="card-luxury p-6 text-center text-sm text-ink-400">{empty}</div>
      ) : (
        <div className="card-luxury divide-y divide-cc-border overflow-hidden">
          {children}
        </div>
      )}
    </section>
  )
}

function Row({
  row, action, badge, busy, t,
}: {
  row: Row
  action: React.ReactNode
  badge?: React.ReactNode
  busy: boolean
  t: (k: string) => string
}) {
  return (
    <div className={cn('p-3 flex items-center gap-3 flex-wrap', busy && 'opacity-50')}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <Link
            href={`/manager/reservations/${row.reservation.id}`}
            className="text-ink-700 hover:text-sage-600 font-medium truncate"
          >
            {row.guestName}
          </Link>
          <span className="text-[10px] font-mono text-ink-400">{row.reservation.confirmationCode}</span>
          {badge}
        </div>
        <div className="text-[11px] text-ink-500 mt-0.5 flex items-center gap-2 flex-wrap">
          {row.room && (
            <span className="inline-flex items-center gap-1">
              <BedDouble size={11} strokeWidth={1.5} />#{row.room.number}
            </span>
          )}
          {!row.room && (
            <span className="text-status-attention">{t('today.noRoom')}</span>
          )}
          <span className="inline-flex items-center gap-1">
            <Clock size={11} strokeWidth={1.5} />
            {row.item.checkInDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })}
            {' → '}
            {row.item.checkOutDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })}
          </span>
        </div>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  )
}
