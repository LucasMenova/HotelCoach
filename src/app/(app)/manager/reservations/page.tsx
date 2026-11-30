'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Calendar, Plus, X, User, LogIn, LogOut, Ban, Zap,
  Users as UsersIcon, BedDouble, Globe, Phone, Heart, EyeOff, Lock,
  AlertTriangle, Building2, Receipt,
} from 'lucide-react'
import { displayPhone, defaultMessageFor } from '@/lib/whatsapp'
import { translateRpcError } from '@/lib/rpc-errors'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { WhatsAppButton } from '@/components/shared/WhatsAppButton'
import {
  reservationMapper, reservationItemMapper, roomTypeMapper,
  roomMapper, ratePlanMapper, hotelGuestMapper,
} from '@/lib/db-mappers'
import type {
  Reservation, ReservationItem, RoomType, Room, RatePlan,
  HotelGuest, ReservationChannel, GuestDocumentType,
} from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type View = 'list' | 'timeline'

type ResForm = {
  guestId: string
  guestName: string
  guestEmail: string
  guestPhone: string
  guestDoc: string
  guestDocType: GuestDocumentType
  channel: ReservationChannel
  checkIn: string
  checkOut: string
  adults: string
  children: string
  roomTypeId: string
  roomId: string
  ratePlanId: string
  specialRequests: string
  // Empresa/agência: o servidor aplica a tarifa do contrato vigente.
  corporateAccountId: string
  // Lista de espera que originou a reserva (promovida na mesma transação).
  waitlistId: string
  // Gerente/proprietário pode passar por cima de restrições de venda
  // (stop-sell, LOS, CTA/CTD, kill switch). Disponibilidade nunca.
  overrideRestrictions: boolean
  // Group booking: quartos adicionais que compartilham dates/guest
  // mas têm seu próprio room_type/room/capacidade. Cada um gera um
  // reservation_item extra.
  extraRooms: ExtraRoom[]
}

type ExtraRoom = {
  roomTypeId: string
  roomId: string
  adults: string
  children: string
}

type CorporateAccount = { id: string; code: string; legal_name: string; trade_name: string | null }

// Cotação calculada no servidor (reservation_quote / create_reservation).
type QuoteIssue = { code: string; message: string; room_index?: number; date?: string }
type QuoteRoom = {
  index: number
  room_type_name: string
  room_number: string | null
  subtotal: number
  tax_amount: number
  total: number
  contract_applied: boolean
  nightly: { date: string; price: number; base_price: number }[]
}
type Quote = {
  ok: boolean
  errors: QuoteIssue[]
  warnings: QuoteIssue[]
  nights?: number
  rooms?: QuoteRoom[]
  contract?: { code: string; name: string; account_name: string | null; applied: boolean } | null
  taxes?: { configured: boolean; iss_mode: string; iss_rate: number; service_fee_rate: number | null; tourism_tax_mode: string; tourism_tax_label: string | null }
  totals?: { subtotal: number; tax_amount: number; total: number; iss_included: number; iss_added: number; service_fee: number; tourism_tax: number }
}
type CreateResult = {
  ok: boolean
  error?: string
  message?: string
  errors?: QuoteIssue[]
  reservationId?: string
  confirmationCode?: string
  postedNights?: number
  warnings?: QuoteIssue[]
}
type OverbookingAlert = { date: string; room_type_name: string; excess: number }

// Códigos que um gerente pode liberar com "passar por cima".
const OVERRIDABLE = new Set([
  'stop_sell', 'sales_closed', 'closed_to_arrival', 'closed_to_departure', 'min_los', 'max_los',
  'min_los_not_met', 'max_los_exceeded', 'advance_purchase_required', 'too_far_in_advance',
  'plan_not_yet_valid', 'plan_expired', 'allotment', 'past_check_in', 'rate_not_found',
])

function brl(n: number | undefined | null): string {
  return (n ?? 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

function buildPayload(form: ResForm) {
  return {
    guest: form.guestId
      ? { id: form.guestId }
      : {
          full_name: form.guestName.trim(),
          email: form.guestEmail.trim() || null,
          phone: form.guestPhone.trim() || null,
          document_type: form.guestDoc.trim() ? form.guestDocType : null,
          document_number: form.guestDoc.trim() || null,
        },
    check_in: form.checkIn,
    check_out: form.checkOut,
    channel: form.channel,
    rate_plan_id: form.ratePlanId || null,
    corporate_account_id: form.corporateAccountId || null,
    waitlist_id: form.waitlistId || null,
    override_restrictions: form.overrideRestrictions,
    special_requests: form.specialRequests.trim() || null,
    rooms: [
      { room_type_id: form.roomTypeId, room_id: form.roomId || null, adults: parseInt(form.adults, 10) || 1, children: parseInt(form.children, 10) || 0 },
      ...form.extraRooms.map(er => ({
        room_type_id: er.roomTypeId, room_id: er.roomId || null,
        adults: parseInt(er.adults, 10) || 1, children: parseInt(er.children, 10) || 0,
      })),
    ],
  }
}

// Local-timezone-safe YMD (avoids toISOString() UTC drift at midnight)
function toYmd(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d); x.setDate(x.getDate() + n); return x
}
function todayYmd(): string {
  const d = new Date(); d.setHours(0, 0, 0, 0); return toYmd(d)
}
function statusBadge(status: Reservation['status']): { label: string; cls: string } {
  const map: Record<Reservation['status'], { label: string; cls: string }> = {
    tentative:   { label: 'Pendente',   cls: 'bg-status-attention-soft text-status-attention-text border border-status-attention-border' },
    confirmed:   { label: 'Confirmada', cls: 'bg-status-progress-soft text-status-progress-text border border-status-progress-border' },
    checked_in:  { label: 'Hospedada',  cls: 'bg-status-ready text-bone-50 border border-status-ready' },
    checked_out: { label: 'Encerrada',  cls: 'bg-bone-200 text-ink-400 border border-bone-300' },
    cancelled:   { label: 'Cancelada',  cls: 'bg-status-alert-soft text-status-alert-text border border-status-alert-border' },
    no_show:     { label: 'No-show',    cls: 'bg-clay-50 text-clay-600 border border-clay-200' },
  }
  return map[status]
}

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  unpaid: 'Não pago',
  partial: 'Parcial',
  paid: 'Pago',
  refunded: 'Estornado',
}

const CHANNEL_LABELS: Record<ReservationChannel, string> = {
  direct:      'Direto',
  booking_com: 'Booking.com',
  airbnb:      'Airbnb',
  expedia:     'Expedia',
  decolar:     'Decolar',
  agoda:       'Agoda',
  walk_in:     'Walk-in',
  phone:       'Telefone',
  whatsapp:    'WhatsApp',
  email:       'E-mail',
  other:       'Outro',
}

// (helpers whatsappUrl/displayPhone movidos pra lib/whatsapp.ts)

const defaultForm = (): ResForm => {
  const today = todayYmd()
  const tomorrow = toYmd(addDays(new Date(), 1))
  return {
    guestId: '', guestName: '', guestEmail: '', guestPhone: '', guestDoc: '',
    guestDocType: 'cpf',
    channel: 'direct',
    checkIn: today, checkOut: tomorrow,
    adults: '1', children: '0',
    roomTypeId: '', roomId: '', ratePlanId: '',
    specialRequests: '',
    corporateAccountId: '',
    waitlistId: '',
    overrideRestrictions: false,
    extraRooms: [],
  }
}

export default function ReservationsPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { isOwner, isManager } = useAuth()
  const propertyId = currentProperty?.id
  const prefillDone = useRef(false)

  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<View>('list')
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [items, setItems] = useState<ReservationItem[]>([])
  const [rooms, setRooms] = useState<Room[]>([])
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  const [plans, setPlans] = useState<RatePlan[]>([])
  const [guests, setGuests] = useState<HotelGuest[]>([])
  const [accounts, setAccounts] = useState<CorporateAccount[]>([])
  const [overbooking, setOverbooking] = useState<OverbookingAlert[]>([])
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<ResForm>(defaultForm())
  const [saving, setSaving] = useState(false)
  const [statusFilter, setStatusFilter] = useState<Reservation['status'] | 'all'>('all')
  const [showWalkIn, setShowWalkIn] = useState(false)
  const [walkInForm, setWalkInForm] = useState({
    guestId: '' as string,              // '' = novo guest
    guestName: '',
    guestDoc: '',
    guestDocType: 'cpf' as GuestDocumentType,
    guestEmail: '',
    guestPhone: '',
    roomId: '',
    checkIn: todayYmd(),
    checkOut: toYmd(addDays(new Date(), 1)),
    adults: '1',
    children: '0',
  })

  const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d }, [])
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(today, i)), [today])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const horizonStart = toYmd(addDays(today, -30))
      const [resRes, itemsRes, roomsRes, typesRes, plansRes, guestsRes, accRes, obRes] = await Promise.all([
        supabase.from('reservations').select('*').eq('property_id', propertyId)
          .gte('check_in_date', horizonStart)
          .order('check_in_date'),
        supabase.from('reservation_items').select('*').eq('property_id', propertyId)
          .gte('check_in_date', horizonStart),
        supabase.from('rooms').select('*').eq('property_id', propertyId).eq('active', true).order('number'),
        supabase.from('room_types').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
        supabase.from('rate_plans').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
        supabase.from('hotel_guests').select('*').eq('property_id', propertyId).order('full_name'),
        supabase.from('corporate_accounts').select('id, code, legal_name, trade_name')
          .eq('property_id', propertyId).eq('active', true).order('legal_name'),
        supabase.rpc('inventory_overbooking_alerts', { p_property_id: propertyId, p_days: 60 }),
      ])
      if (resRes.error) toast.error(resRes.error.message)
      setReservations((resRes.data ?? []).map(reservationMapper.fromDb))
      setItems((itemsRes.data ?? []).map(reservationItemMapper.fromDb))
      setRooms((roomsRes.data ?? []).map(roomMapper.fromDb))
      setRoomTypes((typesRes.data ?? []).map(roomTypeMapper.fromDb))
      setPlans((plansRes.data ?? []).map(ratePlanMapper.fromDb))
      setGuests((guestsRes.data ?? []).map(hotelGuestMapper.fromDb))
      setAccounts((accRes.data ?? []) as CorporateAccount[])
      const ob = obRes.data as { ok?: boolean; alerts?: OverbookingAlert[] } | null
      setOverbooking(!obRes.error && ob?.ok ? ob.alerts ?? [] : [])
    } finally {
      setLoading(false)
    }
  }, [propertyId, today])

  usePageBootstrap(load, setLoading)

  // Lista de espera → reserva: /manager/reservations?prefill_waitlist=<id>
  // (lido de window.location para não exigir Suspense com useSearchParams)
  useEffect(() => {
    if (!propertyId || prefillDone.current) return
    const prefillWaitlistId = new URLSearchParams(window.location.search).get('prefill_waitlist')
    if (!prefillWaitlistId) return
    prefillDone.current = true
    void (async () => {
      const { data } = await supabase.from('reservation_waitlist')
        .select('id, contact_name, contact_phone, contact_email, room_type_id, check_in_date, check_out_date, adults, children, notes, status')
        .eq('id', prefillWaitlistId).eq('property_id', propertyId).maybeSingle()
      if (!data || data.status !== 'waiting') {
        toast.error(tt('res.waitlistHandled', 'Esta entrada da lista de espera já foi tratada.'))
        return
      }
      setForm({
        ...defaultForm(),
        guestName: data.contact_name ?? '',
        guestPhone: data.contact_phone ?? '',
        guestEmail: data.contact_email ?? '',
        checkIn: data.check_in_date,
        checkOut: data.check_out_date,
        adults: String(data.adults ?? 1),
        children: String(data.children ?? 0),
        roomTypeId: data.room_type_id ?? '',
        specialRequests: data.notes ?? '',
        channel: 'phone',
        waitlistId: data.id,
      })
      setShowForm(true)
    })()
  }, [propertyId, tt])

  // Atalhos (desktop): Ctrl+N nova reserva, Esc fecha o formulário aberto.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        setForm(defaultForm()); setShowForm(true)
      } else if (e.key === 'Escape') {
        setShowForm(false); setShowWalkIn(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const guestById = useMemo(() => {
    const m = new Map<string, HotelGuest>()
    guests.forEach(g => m.set(g.id, g))
    return m
  }, [guests])

  const itemsByRes = useMemo(() => {
    const m = new Map<string, ReservationItem[]>()
    items.forEach(i => {
      const arr = m.get(i.reservationId) ?? []
      arr.push(i)
      m.set(i.reservationId, arr)
    })
    return m
  }, [items])

  const filtered = useMemo(() => {
    return reservations.filter(r => statusFilter === 'all' || r.status === statusFilter)
  }, [reservations, statusFilter])

  // Timeline — map room_id to list of reservation_items with dates in window
  const timelineRows = useMemo(() => {
    const rowsByRoom = new Map<string, { room: Room; items: { item: ReservationItem; res: Reservation }[] }>()
    rooms.forEach(r => rowsByRoom.set(r.id, { room: r, items: [] }))
    const windowStart = days[0]
    const windowEnd = days[days.length - 1]
    const resById = new Map(reservations.map(r => [r.id, r]))
    items.forEach(item => {
      if (!item.roomId) return
      if (item.checkOutDate < windowStart) return
      if (item.checkInDate > windowEnd) return
      const row = rowsByRoom.get(item.roomId)
      const res = resById.get(item.reservationId)
      if (!row || !res) return
      if (res.status === 'cancelled') return
      row.items.push({ item, res })
    })
    return Array.from(rowsByRoom.values()).sort((a, b) => a.room.number.localeCompare(b.room.number))
  }, [rooms, items, reservations, days])

  // Criação atômica no servidor: hóspede, reserva, quartos, folio, impostos,
  // contrato e lista de espera numa transação (create_reservation).
  const handleCreate = async () => {
    if (!propertyId) return
    if (!form.guestId && !form.guestName.trim()) { toast.error(t('res.fillGuestName')); return }
    if (!form.roomTypeId) { toast.error(t('res.pickRoomType')); return }
    if (form.checkOut <= form.checkIn) { toast.error(t('res.invalidDates')); return }
    if (form.extraRooms.some(er => !er.roomTypeId)) { toast.error(t('res.pickRoomType')); return }

    setSaving(true)
    try {
      const { data, error } = await supabase.rpc('create_reservation', {
        p_property_id: propertyId,
        p_payload: buildPayload(form),
      })
      if (error) { toast.error(translateRpcError(error, t)); return }
      const r = data as CreateResult
      if (!r.ok) {
        toast.error(r.error ? tt(`res.err.${r.error}`, r.message ?? t('common.error')) : (r.message ?? t('common.error')))
        return
      }
      toast.success(`${t('res.created')}: ${r.confirmationCode}`)
      if (r.warnings && r.warnings.length > 0) toast(r.warnings[0].message)
      setShowForm(false); setForm(defaultForm())
      await load()
    } finally {
      setSaving(false)
    }
  }

  const openCreate = () => { setForm(defaultForm()); setShowForm(true) }

  // Walk-in: hóspede chegou sem reserva, um clique cria res + item + folio
  // + check-in + guest_stay numa única RPC server-side. Pré-selecionamos
  // o primeiro quarto "available" pra default mas o usuário pode trocar.
  const openWalkIn = () => {
    const firstAvailable = rooms.find(r => r.status === 'available')
    setWalkInForm({
      guestId: '',
      guestName: '',
      guestDoc: '',
      guestDocType: 'cpf',
      guestEmail: '',
      guestPhone: '',
      roomId: firstAvailable?.id ?? '',
      checkIn: todayYmd(),
      checkOut: toYmd(addDays(new Date(), 1)),
      adults: '1',
      children: '0',
    })
    setShowWalkIn(true)
  }

  const confirmWalkIn = async () => {
    if (!propertyId) return
    if (!walkInForm.roomId) {
      toast.error(t('res.walkInRoomRequired')); return
    }
    if (!walkInForm.guestId && !walkInForm.guestName.trim()) {
      toast.error(t('res.walkInNameRequired')); return
    }
    const adults = parseInt(walkInForm.adults, 10)
    const children = parseInt(walkInForm.children, 10)
    if (isNaN(adults) || adults < 1 || isNaN(children) || children < 0) {
      toast.error(t('res.editOccupancyExceeded')); return
    }
    if (walkInForm.checkOut <= walkInForm.checkIn) {
      toast.error(t('res.editInvalidDates')); return
    }

    const room = rooms.find(r => r.id === walkInForm.roomId)
    if (!room) { toast.error(t('res.walkInRoomRequired')); return }

    setSaving(true)
    try {
      const { data, error } = await supabase.rpc('create_reservation', {
        p_property_id: propertyId,
        p_payload: {
          walk_in: true,
          check_in: walkInForm.checkIn,
          check_out: walkInForm.checkOut,
          guest: walkInForm.guestId
            ? { id: walkInForm.guestId }
            : {
                full_name: walkInForm.guestName.trim(),
                email: walkInForm.guestEmail.trim() || null,
                phone: walkInForm.guestPhone.trim() || null,
                document_type: walkInForm.guestDoc.trim() ? walkInForm.guestDocType : null,
                document_number: walkInForm.guestDoc.trim() || null,
              },
          rooms: [{ room_type_id: room.roomTypeId, room_id: room.id, adults, children }],
        },
      })
      if (error) { toast.error(translateRpcError(error, t)); return }
      const result = data as CreateResult
      if (!result.ok) {
        toast.error(result.error ? tt(`res.err.${result.error}`, result.message ?? t('common.error')) : (result.message ?? t('common.error')))
        return
      }
      toast.success(`${t('res.walkInDone')} · ${result.confirmationCode}`)
      setShowWalkIn(false)
      await load()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen">
      <Header title={t('res.title')} />

      <div className="px-4 sm:px-6 md:px-10 py-6 md:py-8 max-w-7xl mx-auto">
        <Reveal className="flex items-end justify-between gap-4 flex-wrap mb-7">
          <div>
            <p className="kicker">{t('res.subtitle')}</p>
            <h1 className="font-display text-[34px] md:text-mh-display-l leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">{t('res.title')}</h1>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={openWalkIn} className="cc-btn-secondary inline-flex items-center gap-2" title="Walk-in">
              <Zap size={16} strokeWidth={1.5} />
              {t('res.walkIn')}
            </button>
            <button onClick={openCreate} className="cc-btn-primary inline-flex items-center gap-2">
              <Plus size={16} strokeWidth={1.5} />
              {t('res.new')}
            </button>
          </div>
        </Reveal>

        {overbooking.length > 0 && (
          <div role="alert" className="mb-5 flex items-start gap-3 p-4 rounded-[14px] bg-status-alert-soft border border-status-alert-border text-status-alert-text">
            <AlertTriangle size={16} strokeWidth={1.5} className="shrink-0 mt-0.5" />
            <div className="min-w-0 text-[13px] leading-relaxed">
              <p className="font-medium">
                {tt('res.overbookingTitle', 'Vendido acima do inventário')} · {overbooking.length} {overbooking.length === 1 ? tt('res.night', 'noite') : tt('res.nights', 'noites')}
              </p>
              <p className="mt-0.5">
                {overbooking.slice(0, 3).map(a =>
                  `${new Date(`${a.date}T12:00:00`).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })} · ${a.room_type_name} +${a.excess}`,
                ).join('  ·  ')}
                {overbooking.length > 3 ? ' …' : ''}
              </p>
              <p className="mono-label !text-[10px] mt-1.5 !text-status-alert-text/80">
                {tt('res.overbookingHint', 'Reservas de OTA nunca são recusadas. Realoque, faça upgrade ou feche a venda.')}
              </p>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
          <div className="inline-flex gap-1 p-1 rounded-full glass-subtle" role="tablist">
            {(['list', 'timeline'] as const).map(v => (
              <button
                key={v}
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={cn(
                  'px-4 py-1.5 text-xs rounded-full transition-colors duration-mh-fast ease-mh',
                  view === v ? 'mh-nav-pill text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700',
                )}
              >
                {v === 'list' ? t('res.viewList') : t('res.viewTimeline')}
              </button>
            ))}
          </div>
          {view === 'list' && (
            <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label={t('res.filterAll')}>
              {(['all', 'tentative', 'confirmed', 'checked_in', 'checked_out', 'cancelled'] as const).map(st => {
                const active = statusFilter === st
                const count = st === 'all' ? reservations.length : reservations.filter(r => r.status === st).length
                return (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    aria-pressed={active}
                    className={cn(
                      'tap-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border transition-colors duration-mh-fast ease-mh',
                      active
                        ? 'bg-ink-700 text-bone-50 border-ink-700 dark:bg-bone-100 dark:text-ink-700 dark:border-bone-100'
                        : 'glass-subtle border-transparent text-ink-500 hover:text-ink-700',
                    )}
                  >
                    {st === 'all' ? t('res.filterAll') : t(`res.status.${st}`)}
                    <span className={cn('font-mono text-[10px] tabular-nums', active ? 'opacity-70' : 'text-ink-300')}>{count}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {loading ? (
          <div className="card-luxury divide-y divide-bone-200 overflow-hidden" aria-busy="true">
            <span className="sr-only">{t('common.loading')}</span>
            {[0, 1, 2, 3, 4].map(i => (
              <div key={i} className="p-4 flex items-center gap-4">
                <div className="w-11 h-11 rounded-full skeleton-shimmer bg-bone-200" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-48 rounded-full skeleton-shimmer bg-bone-200" />
                  <div className="h-2.5 w-72 max-w-full rounded-full skeleton-shimmer bg-bone-200" />
                </div>
                <div className="h-4 w-20 rounded-full skeleton-shimmer bg-bone-200" />
              </div>
            ))}
          </div>
        ) : view === 'list' ? (
          filtered.length === 0 ? (
            <EmptyState
              icon={<Calendar size={24} strokeWidth={1.5} />}
              title={t('res.empty')}
              description={t('res.emptyDesc')}
            />
          ) : (
            <div className="card-luxury divide-y divide-bone-200 overflow-hidden">
              {filtered.map(r => {
                const g = r.primaryGuestId ? guestById.get(r.primaryGuestId) : null
                const its = itemsByRes.get(r.id) ?? []
                const badge = statusBadge(r.status)
                const roomTypeName = its[0] ? roomTypes.find(rt => rt.id === its[0].roomTypeId)?.name : null
                const adultsLabel = r.adults === 1 ? '1 adulto' : `${r.adults} adultos`
                const childrenLabel = r.children === 0
                  ? null
                  : r.children === 1 ? '1 criança' : `${r.children} crianças`
                const occupancyLabel = childrenLabel ? `${adultsLabel} · ${childrenLabel}` : adultsLabel
                const channelLabel = CHANNEL_LABELS[r.channel] ?? r.channel
                return (
                  <Link
                    key={r.id}
                    href={`/manager/reservations/${r.id}`}
                    className="group block px-4 py-3.5 sm:px-5 hover:bg-sage-500/[0.05] transition-colors duration-mh-fast ease-mh"
                  >
                    <div className="flex items-start gap-4">
                      {/* Avatar — verdigris com inicial. Pra futuro:
                          se hotel_guests.photo_url existir, troca pra <img>. */}
                      <div className="w-11 h-11 rounded-full bg-gradient-to-br from-sage-400 to-sage-600 text-bone-50 flex items-center justify-center font-display text-lg shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] transition-transform duration-mh-base ease-mh-spring group-hover:scale-105">
                        {g ? g.fullName.charAt(0).toUpperCase() : '?'}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-medium text-ink-700 group-hover:text-sage-600 transition-colors duration-mh-fast">
                            {g?.isIncognito ? '— oculto —' : (g?.fullName ?? t('res.noGuest'))}
                          </p>
                          <span className={cn('text-[10px] px-2 py-0.5 rounded-full font-medium', badge.cls)}>
                            {badge.label}
                          </span>
                          {g?.isHabitue && (
                            <span
                              className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-clay-50 text-clay-600 border border-clay-200"
                              title={g.habitueNotes ?? 'Hóspede frequente'}
                            >
                              <Heart size={9} strokeWidth={1.5} />
                              Habitué
                            </span>
                          )}
                          {g?.isIncognito && (
                            <span
                              className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-status-alert-soft text-status-alert-text border border-status-alert-border"
                              title="Privacidade total"
                            >
                              <EyeOff size={9} strokeWidth={1.5} />
                              Incógnito
                            </span>
                          )}
                          <span className="mono-label !text-[10.5px]">{r.confirmationCode}</span>
                        </div>

                        {/* Linha 1 — datas + ocupação + tipo de quarto + canal,
                            todos com ícones discretos pra ficar legível mesmo
                            sem hover. */}
                        <div className="text-xs text-ink-500 mt-1.5 flex items-center gap-x-4 gap-y-1 flex-wrap">
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Calendar size={12} strokeWidth={1.5} className="text-ink-400" />
                            {r.checkInDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
                            <span className="text-ink-400">→</span>
                            {r.checkOutDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })}
                            <span className="text-ink-400">·</span>
                            {r.nights} {r.nights === 1 ? 'noite' : 'noites'}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <UsersIcon size={12} strokeWidth={1.5} className="text-ink-400" />
                            {occupancyLabel}
                          </span>
                          {roomTypeName && (
                            <span className="inline-flex items-center gap-1">
                              <BedDouble size={12} strokeWidth={1.5} className="text-ink-400" />
                              {roomTypeName}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1">
                            <Globe size={12} strokeWidth={1.5} className="text-ink-400" />
                            {channelLabel}
                          </span>
                        </div>

                        {/* Linha 2 — telefone + botão WhatsApp pra falar
                            direto com hóspede sem sair do sistema. */}
                        {g?.phone && (
                          <div className="mt-2 flex items-center gap-2 flex-wrap">
                            <span className="text-[11px] text-ink-600 inline-flex items-center gap-1">
                              <Phone size={11} strokeWidth={1.5} className="text-ink-400" />
                              {displayPhone(g.phone)}
                            </span>
                            <WhatsAppButton
                              phone={g.phone}
                              guestFirstName={g.fullName.split(' ')[0]}
                              defaultMessage={defaultMessageFor(
                                r.status === 'checked_in' ? 'in_house'
                                  : r.status === 'checked_out' ? 'post_stay'
                                  : 'pre_arrival',
                                g.fullName.split(' ')[0],
                                r.confirmationCode,
                                r.checkInDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'long', year: 'numeric' }),
                                currentProperty?.name ?? 'hotel',
                              )}
                            />
                          </div>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        {r.confidentialRate ? (
                          <div
                            className="text-sm font-medium text-ink-400 tabular-nums inline-flex items-center gap-1"
                            title={`Tarifa confidencial${r.rateOwner ? ` · ${r.rateOwner}` : ''}`}
                          >
                            <Lock size={11} strokeWidth={1.5} />
                            R$ •••
                          </div>
                        ) : (
                          <div className="font-display text-[17px] text-ink-700 tabular-nums leading-tight">
                            R$ {r.totalAmount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                          </div>
                        )}
                        <div className={cn(
                          'mono-label !text-[10px] mt-0.5',
                          !r.confidentialRate && r.paymentStatus === 'paid' && '!text-sage-600',
                          !r.confidentialRate && r.paymentStatus === 'unpaid' && '!text-clay-600',
                        )}>
                          {r.confidentialRate && r.rateOwner
                            ? r.rateOwner
                            : (PAYMENT_STATUS_LABELS[r.paymentStatus] ?? r.paymentStatus)}
                        </div>
                      </div>
                    </div>
                  </Link>
                )
              })}
            </div>
          )
        ) : (
          <div className="card-luxury overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-bone-200">
                  <th className="text-left px-3 py-2.5 sticky left-0 bg-mh-surface z-10 min-w-[120px]">
                    <span className="kicker !text-[10px]">{t('res.room')}</span>
                  </th>
                  {days.map((d, di) => {
                    const isToday = di === 0
                    const isWeekend = d.getDay() === 0 || d.getDay() === 6
                    return (
                      <th
                        key={toYmd(d)}
                        className={cn(
                          'px-1 py-2 font-normal whitespace-nowrap min-w-[44px]',
                          isToday ? 'border-b-2 border-clay-400 text-clay-600' : 'text-ink-500',
                          isWeekend && !isToday && 'bg-bone-100',
                        )}
                      >
                        <div className={cn('mono-label !text-[9.5px]', isToday && '!text-clay-600')}>
                          {d.toLocaleDateString(getBcpLocaleNow(), { weekday: 'narrow' })}
                        </div>
                        <div className={cn('font-mono tabular-nums text-[12px] mt-0.5', isToday && 'font-semibold')}>{d.getDate()}</div>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {timelineRows.map(row => (
                  <tr key={row.room.id} className="relative border-b border-bone-200 last:border-0">
                    <td className="px-3 py-2 sticky left-0 bg-mh-surface z-10">
                      <div className="font-mono text-[13px] text-ink-700 font-medium tabular-nums">{row.room.number}</div>
                      <div className="mono-label !text-[9.5px]">
                        {roomTypes.find(rt => rt.id === row.room.roomTypeId)?.code}
                      </div>
                    </td>
                    {days.map((d, di) => {
                      const isToday = di === 0
                      const cellBorder = isToday ? 'border-l-2 border-clay-400/50' : 'border-l border-bone-200'
                      const occupying = row.items.find(({ item }) =>
                        d >= item.checkInDate && d < item.checkOutDate,
                      )
                      if (!occupying) {
                        return (
                          <td
                            key={toYmd(d)}
                            className={cn('h-11', cellBorder, isToday && 'bg-clay-400/[0.04]')}
                          />
                        )
                      }
                      const g = occupying.res.primaryGuestId ? guestById.get(occupying.res.primaryGuestId) : null
                      const isStart = toYmd(d) === toYmd(occupying.item.checkInDate) || di === 0
                      const isEnd = toYmd(addDays(d, 1)) === toYmd(occupying.item.checkOutDate) || di === days.length - 1
                      const bg =
                        occupying.res.status === 'checked_in'  ? 'bg-sage-500 text-bone-50' :
                        occupying.res.status === 'tentative'   ? 'bg-clay-100 text-clay-600' :
                        occupying.res.status === 'checked_out' ? 'bg-bone-200 text-ink-400' :
                                                                 'bg-sage-200 text-sage-700'
                      return (
                        <td key={toYmd(d)} className={cn('h-11 p-0 relative', cellBorder)}>
                          <Link
                            href={`/manager/reservations/${occupying.res.id}`}
                            className={cn(
                              'absolute inset-y-1.5 text-[10.5px] font-medium px-2 flex items-center overflow-hidden whitespace-nowrap',
                              'transition-[filter,box-shadow] duration-mh-fast ease-mh hover:brightness-105 hover:shadow-cc-sm',
                              isStart ? 'left-1 rounded-l-full' : 'left-0',
                              isEnd ? 'right-1 rounded-r-full' : 'right-0',
                              bg,
                            )}
                            title={`${g?.fullName ?? '?'} · ${occupying.res.confirmationCode}`}
                          >
                            {isStart && <span className="truncate">{g?.fullName ?? '?'}</span>}
                          </Link>
                        </td>
                      )
                    })}
                  </tr>
                ))}
                {timelineRows.length === 0 && (
                  <tr>
                    <td colSpan={days.length + 1} className="p-10 text-center">
                      <span className="font-display text-[18px] text-ink-500">{t('res.noRooms')}</span>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Quick stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-6">
          <StatTile label={t('res.stat.inhouse')} value={reservations.filter(r => r.status === 'checked_in').length} icon={LogIn} />
          <StatTile label={t('res.stat.arrivals')} value={reservations.filter(r => r.status === 'confirmed' && toYmd(r.checkInDate) === todayYmd()).length} icon={Calendar} />
          <StatTile label={t('res.stat.departures')} value={reservations.filter(r => r.status === 'checked_in' && toYmd(r.checkOutDate) === todayYmd()).length} icon={LogOut} />
          <StatTile label={t('res.stat.cancelled')} value={reservations.filter(r => r.status === 'cancelled').length} icon={Ban} />
        </div>
      </div>

      {showForm && (
        <ReservationForm
          form={form}
          setForm={setForm}
          guests={guests}
          roomTypes={roomTypes}
          rooms={rooms}
          items={items}
          plans={plans}
          accounts={accounts}
          propertyId={propertyId ?? ''}
          canOverride={isOwner || isManager}
          saving={saving}
          onClose={() => setShowForm(false)}
          onSave={handleCreate}
        />
      )}

      {showWalkIn && (
        <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
          <div className="glass-strong w-full md:max-w-lg rounded-t-[28px] md:rounded-[28px] p-6 max-h-[90vh] overflow-y-auto animate-slide-up">
            <div className="flex items-start justify-between gap-3 mb-1">
              <div>
                <p className="kicker">Walk-in</p>
                <h2 className="font-display text-[24px] leading-tight text-ink-700 mt-1">{t('res.walkInTitle')}</h2>
              </div>
              <button onClick={() => setShowWalkIn(false)} aria-label={t('common.cancel')} className="p-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-[13px] text-ink-400 mb-5">{t('res.walkInDesc')}</p>

            {/* Guest picker — existing OR new (simple radio-like toggle via select) */}
            <div className="mb-3">
              <label className="cc-label">{t('res.guest')}</label>
              <select
                value={walkInForm.guestId}
                onChange={(e) => setWalkInForm(p => ({ ...p, guestId: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
              >
                <option value="">— {t('res.walkInGuestNew')} —</option>
                {guests.map(g => (
                  <option key={g.id} value={g.id}>{g.fullName}</option>
                ))}
              </select>
            </div>

            {/* Inline new-guest fields (only when no existing guest picked) */}
            {!walkInForm.guestId && (
              <div className="mb-3 space-y-2 border-l-2 border-sage-200 pl-3">
                <div>
                  <label className="cc-label">
                    {t('res.walkInGuestName')} *
                  </label>
                  <input
                    value={walkInForm.guestName}
                    onChange={(e) => setWalkInForm(p => ({ ...p, guestName: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                    autoFocus
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="cc-label">Documento</label>
                    <input
                      value={walkInForm.guestDoc}
                      onChange={(e) => setWalkInForm(p => ({ ...p, guestDoc: e.target.value }))}
                      className="cc-input !py-1.5 !text-sm w-full"
                      placeholder="CPF / passaporte"
                    />
                  </div>
                  <div>
                    <label className="cc-label">Tipo</label>
                    <select
                      value={walkInForm.guestDocType}
                      onChange={(e) => setWalkInForm(p => ({ ...p, guestDocType: e.target.value as GuestDocumentType }))}
                      className="cc-input !py-1.5 !text-sm w-full"
                    >
                      <option value="cpf">CPF</option>
                      <option value="passport">Passaporte</option>
                      <option value="rg">RG</option>
                      <option value="foreign_id">ID estrangeiro</option>
                      <option value="cnpj">CNPJ</option>
                    </select>
                  </div>
                  <div>
                    <label className="cc-label">E-mail</label>
                    <input
                      type="email"
                      value={walkInForm.guestEmail}
                      onChange={(e) => setWalkInForm(p => ({ ...p, guestEmail: e.target.value }))}
                      className="cc-input !py-1.5 !text-sm w-full"
                    />
                  </div>
                  <div>
                    <label className="cc-label">Telefone</label>
                    <input
                      value={walkInForm.guestPhone}
                      onChange={(e) => setWalkInForm(p => ({ ...p, guestPhone: e.target.value }))}
                      className="cc-input !py-1.5 !text-sm w-full"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Room select — only rooms NOT in maintenance/out_of_order */}
            <div className="mb-3">
              <label className="cc-label">{t('res.room')} *</label>
              <select
                value={walkInForm.roomId}
                onChange={(e) => setWalkInForm(p => ({ ...p, roomId: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
              >
                <option value="">—</option>
                {rooms
                  .filter(r => r.status !== 'maintenance' && r.status !== 'out_of_order')
                  .map(r => {
                    const rt = roomTypes.find(rt => rt.id === r.roomTypeId)
                    return (
                      <option key={r.id} value={r.id}>
                        #{r.number}{rt ? ` · ${rt.name}` : ''} ({r.status})
                      </option>
                    )
                  })}
              </select>
              {rooms.filter(r => r.status === 'available').length === 0 && (
                <p className="text-[11px] text-status-attention-text mt-1">{t('res.walkInNoRoom')}</p>
              )}
            </div>

            {/* Dates + occupancy */}
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <label className="cc-label">{t('res.editCheckIn')}</label>
                <input
                  type="date"
                  value={walkInForm.checkIn}
                  onChange={(e) => setWalkInForm(p => ({ ...p, checkIn: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div>
                <label className="cc-label">{t('res.editCheckOut')}</label>
                <input
                  type="date"
                  value={walkInForm.checkOut}
                  onChange={(e) => setWalkInForm(p => ({ ...p, checkOut: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div>
                <label className="cc-label">{t('res.editAdults')}</label>
                <input
                  type="number"
                  min="1"
                  value={walkInForm.adults}
                  onChange={(e) => setWalkInForm(p => ({ ...p, adults: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div>
                <label className="cc-label">{t('res.editChildren')}</label>
                <input
                  type="number"
                  min="0"
                  value={walkInForm.children}
                  onChange={(e) => setWalkInForm(p => ({ ...p, children: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
            </div>

            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowWalkIn(false)} className="cc-btn-secondary flex-1" disabled={saving}>
                {t('common.cancel')}
              </button>
              <button
                onClick={confirmWalkIn}
                className="cc-btn-primary flex-1 inline-flex items-center justify-center gap-2"
                disabled={saving}
              >
                <Zap size={14} strokeWidth={1.5} />
                {saving ? t('common.saving') : t('res.walkIn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function StatTile({ label, value, icon: Icon }: { label: string; value: number; icon: typeof User }) {
  return (
    <div className="card-luxury p-3.5 flex items-center gap-3">
      <div className="w-10 h-10 rounded-full bg-sage-500/[0.08] text-sage-600 flex items-center justify-center shrink-0">
        <Icon size={16} strokeWidth={1.5} />
      </div>
      <div className="min-w-0">
        <div className="text-[26px] leading-none font-display text-ink-700 tabular-nums">
          <CountUp value={value} />
        </div>
        <div className="kicker !text-[10px] mt-1 truncate">{label}</div>
      </div>
    </div>
  )
}

function ReservationForm({
  form, setForm, guests, roomTypes, rooms, items, plans, accounts, propertyId, canOverride, saving, onClose, onSave,
}: {
  form: ResForm
  setForm: (f: ResForm | ((prev: ResForm) => ResForm)) => void
  guests: HotelGuest[]
  roomTypes: RoomType[]
  rooms: Room[]
  items: ReservationItem[]
  plans: RatePlan[]
  accounts: CorporateAccount[]
  propertyId: string
  canOverride: boolean
  saving: boolean
  onClose: () => void
  onSave: () => void
}) {
  const { t, tt } = useTheme()

  // Cotação no servidor (preço noite a noite, contrato, impostos,
  // disponibilidade por tipo e restrições). Recalcula com atraso curto.
  const [quote, setQuote] = useState<Quote | null>(null)
  const [quoting, setQuoting] = useState(false)
  const payloadKey = JSON.stringify(buildPayload(form))
  const ready = !!form.roomTypeId && form.checkOut > form.checkIn && form.extraRooms.every(er => !!er.roomTypeId)
  useEffect(() => {
    if (!propertyId || !ready) { setQuote(null); return }
    let cancelled = false
    const timer = setTimeout(async () => {
      setQuoting(true)
      try {
        const { data, error } = await supabase.rpc('reservation_quote', {
          p_property_id: propertyId,
          p_payload: JSON.parse(payloadKey),
        })
        if (!cancelled) setQuote(error ? null : (data as Quote))
      } finally {
        if (!cancelled) setQuoting(false)
      }
    }, 350)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [propertyId, ready, payloadKey])

  const blocking = (quote?.errors ?? []).filter(e => !(form.overrideRestrictions && canOverride && OVERRIDABLE.has(e.code)))
  const overridable = canOverride && (quote?.errors ?? []).some(e => OVERRIDABLE.has(e.code))
  const canSave = !saving && (!!form.guestId || !!form.guestName.trim()) && ready && !!quote && (quote.ok || blocking.length === 0)

  // Rooms compatible with the picked type AND not occupied/maintenance/out_of_order,
  // AND not already assigned to an overlapping reservation in the same window.
  const availableRooms = useMemo(() => {
    if (!form.roomTypeId) return []
    const ci = form.checkIn
    const co = form.checkOut
    const overlappingByRoom = new Set<string>()
    for (const it of items) {
      if (!it.roomId) continue
      if (it.status === 'cancelled' || it.status === 'checked_out') continue
      const itIn = toYmd(it.checkInDate)
      const itOut = toYmd(it.checkOutDate)
      // overlap iff itIn < co AND itOut > ci
      if (itIn < co && itOut > ci) overlappingByRoom.add(it.roomId)
    }
    return rooms.filter(r =>
      r.roomTypeId === form.roomTypeId &&
      r.status !== 'maintenance' &&
      r.status !== 'out_of_order' &&
      !overlappingByRoom.has(r.id),
    )
  }, [form.roomTypeId, form.checkIn, form.checkOut, rooms, items])
  return (
    <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
      <div className="glass-strong w-full md:max-w-lg rounded-t-[28px] md:rounded-[28px] p-6 max-h-[92vh] overflow-y-auto animate-slide-up">
        <div className="flex items-start justify-between gap-3 mb-5">
          <div>
            <p className="kicker">{t('res.title')}</p>
            <h2 className="font-display text-[24px] leading-tight text-ink-700 mt-1">{t('res.new')}</h2>
          </div>
          <button onClick={onClose} aria-label={t('common.cancel')} className="p-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="cc-label">{t('res.guest')}</label>
            <select
              value={form.guestId}
              onChange={(e) => {
                const id = e.target.value
                const g = guests.find(x => x.id === id)
                setForm(p => ({
                  ...p, guestId: id,
                  guestName: g?.fullName ?? '',
                  guestEmail: g?.email ?? '',
                  guestPhone: g?.phone ?? '',
                  guestDoc: g?.documentNumber ?? '',
                }))
              }}
              className="cc-input !py-2 !text-sm w-full"
            >
              <option value="">{t('res.newGuest')}</option>
              {guests.map(g => <option key={g.id} value={g.id}>{g.fullName}</option>)}
            </select>
          </div>

          {!form.guestId && (
            <>
              <input
                placeholder={t('res.guestName')}
                value={form.guestName}
                onChange={(e) => setForm(p => ({ ...p, guestName: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  placeholder="Email"
                  type="email"
                  value={form.guestEmail}
                  onChange={(e) => setForm(p => ({ ...p, guestEmail: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
                <input
                  placeholder={t('res.guestPhone')}
                  value={form.guestPhone}
                  onChange={(e) => setForm(p => ({ ...p, guestPhone: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <select
                  value={form.guestDocType}
                  onChange={(e) => setForm(p => ({ ...p, guestDocType: e.target.value as GuestDocumentType }))}
                  className="cc-input !py-2 !text-sm w-full"
                >
                  <option value="cpf">CPF</option>
                  <option value="rg">RG</option>
                  <option value="cnpj">CNPJ</option>
                  <option value="passport">{t('res.docPassport')}</option>
                  <option value="foreign_id">{t('res.docForeign')}</option>
                </select>
                <input
                  placeholder={t('res.docNumber')}
                  value={form.guestDoc}
                  onChange={(e) => setForm(p => ({ ...p, guestDoc: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full col-span-2"
                />
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="cc-label">{t('res.checkIn')}</label>
              <input
                type="date"
                value={form.checkIn}
                onChange={(e) => setForm(p => ({ ...p, checkIn: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
              />
            </div>
            <div>
              <label className="cc-label">{t('res.checkOut')}</label>
              <input
                type="date"
                value={form.checkOut}
                onChange={(e) => setForm(p => ({ ...p, checkOut: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="cc-label">{t('res.adults')}</label>
              <input
                type="number" min="1"
                value={form.adults}
                onChange={(e) => setForm(p => ({ ...p, adults: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
              />
            </div>
            <div>
              <label className="cc-label">{t('res.children')}</label>
              <input
                type="number" min="0"
                value={form.children}
                onChange={(e) => setForm(p => ({ ...p, children: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
              />
            </div>
          </div>

          <div>
            <label className="cc-label">{t('res.roomType')}</label>
            <select
              value={form.roomTypeId}
              onChange={(e) => setForm(p => ({ ...p, roomTypeId: e.target.value, roomId: '' }))}
              className="cc-input !py-2 !text-sm w-full"
            >
              <option value="">—</option>
              {roomTypes.map(rt => <option key={rt.id} value={rt.id}>{rt.code} · {rt.name}</option>)}
            </select>
          </div>

          {form.roomTypeId && (
            <div>
              <label className="cc-label">
                {t('res.specificRoom')} <span className="text-ink-400">({t('common.optional')})</span>
              </label>
              <select
                value={form.roomId}
                onChange={(e) => setForm(p => ({ ...p, roomId: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
                disabled={availableRooms.length === 0}
              >
                <option value="">{t('res.assignLater')}</option>
                {availableRooms.map(r => (
                  <option key={r.id} value={r.id}>
                    #{r.number}{r.floor != null ? ` · ${t('res.floor')} ${r.floor}` : ''}
                  </option>
                ))}
              </select>
              {availableRooms.length === 0 && (
                <p className="text-[11px] text-status-attention-text mt-1">{t('res.noRoomsAvailable')}</p>
              )}
            </div>
          )}

          {/* Group booking — quartos adicionais. Mesmos check-in/out. */}
          {form.roomTypeId && (
            <div className="border-t border-bone-200 pt-3">
              {form.extraRooms.length > 0 && (
                <div className="space-y-3 mb-3">
                  <div className="kicker">
                    {t('res.extraRooms')} · {form.extraRooms.length}
                  </div>
                  {form.extraRooms.map((er, idx) => {
                    const compatibleRooms = rooms.filter(r =>
                      r.roomTypeId === er.roomTypeId &&
                      r.status !== 'maintenance' &&
                      r.status !== 'out_of_order'
                    )
                    return (
                      <div key={idx} className="p-3 bg-bone-100 border border-bone-200 rounded-[14px] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-ink-600">
                            {t('res.extraRoom')} {idx + 2}
                          </span>
                          <button
                            type="button"
                            onClick={() => setForm(p => ({
                              ...p,
                              extraRooms: p.extraRooms.filter((_, i) => i !== idx),
                            }))}
                            className="text-[11px] text-status-alert-text hover:underline inline-flex items-center gap-0.5"
                          >
                            <X size={11} strokeWidth={1.5} />
                            {t('res.removeRoom')}
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={er.roomTypeId}
                            onChange={(e) => setForm(p => ({
                              ...p,
                              extraRooms: p.extraRooms.map((x, i) =>
                                i === idx ? { ...x, roomTypeId: e.target.value, roomId: '' } : x
                              ),
                            }))}
                            className="cc-input !py-1.5 !text-xs w-full"
                          >
                            <option value="">{t('res.roomType')}</option>
                            {roomTypes.map(rt => (
                              <option key={rt.id} value={rt.id}>{rt.code}</option>
                            ))}
                          </select>
                          <select
                            value={er.roomId}
                            onChange={(e) => setForm(p => ({
                              ...p,
                              extraRooms: p.extraRooms.map((x, i) =>
                                i === idx ? { ...x, roomId: e.target.value } : x
                              ),
                            }))}
                            className="cc-input !py-1.5 !text-xs w-full"
                            disabled={!er.roomTypeId || compatibleRooms.length === 0}
                          >
                            <option value="">{t('res.assignLater')}</option>
                            {compatibleRooms.map(r => (
                              <option key={r.id} value={r.id}>#{r.number}</option>
                            ))}
                          </select>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="cc-label !mb-1">{t('res.editAdults')}</label>
                            <input
                              type="number"
                              min="1"
                              value={er.adults}
                              onChange={(e) => setForm(p => ({
                                ...p,
                                extraRooms: p.extraRooms.map((x, i) =>
                                  i === idx ? { ...x, adults: e.target.value } : x
                                ),
                              }))}
                              className="cc-input !py-1.5 !text-xs w-full"
                            />
                          </div>
                          <div>
                            <label className="cc-label !mb-1">{t('res.editChildren')}</label>
                            <input
                              type="number"
                              min="0"
                              value={er.children}
                              onChange={(e) => setForm(p => ({
                                ...p,
                                extraRooms: p.extraRooms.map((x, i) =>
                                  i === idx ? { ...x, children: e.target.value } : x
                                ),
                              }))}
                              className="cc-input !py-1.5 !text-xs w-full"
                            />
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
              <button
                type="button"
                onClick={() => setForm(p => ({
                  ...p,
                  extraRooms: [...p.extraRooms, { roomTypeId: '', roomId: '', adults: '1', children: '0' }],
                }))}
                className="tap-press text-xs text-sage-600 hover:text-sage-700 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-sage-500/[0.08]"
              >
                <Plus size={12} strokeWidth={1.5} />
                {t('res.addRoom')}
              </button>
              {form.extraRooms.length > 0 && (
                <p className="text-[10px] text-ink-400 mt-1">{t('res.groupBookingHint')}</p>
              )}
            </div>
          )}

          <div>
            <label className="cc-label inline-flex items-center gap-1.5">
              <Building2 size={12} strokeWidth={1.5} />
              {tt('res.corporateAccount', 'Empresa ou agência')} <span className="text-ink-400">({t('common.optional')})</span>
            </label>
            <select
              value={form.corporateAccountId}
              onChange={(e) => setForm(p => ({ ...p, corporateAccountId: e.target.value }))}
              className="cc-input !py-2 !text-sm w-full"
            >
              <option value="">{tt('res.noCorporate', 'Particular (tarifa de balcão)')}</option>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.trade_name ?? a.legal_name} · {a.code}</option>)}
            </select>
          </div>

          <div>
            <label className="cc-label">{t('res.ratePlan')}</label>
            <select
              value={form.ratePlanId}
              onChange={(e) => setForm(p => ({ ...p, ratePlanId: e.target.value }))}
              className="cc-input !py-2 !text-sm w-full"
            >
              <option value="">—</option>
              {plans.map(rp => <option key={rp.id} value={rp.id}>{rp.code} · {rp.name}</option>)}
            </select>
          </div>

          <div>
            <label className="cc-label">{t('res.channel')}</label>
            <select
              value={form.channel}
              onChange={(e) => setForm(p => ({ ...p, channel: e.target.value as ReservationChannel }))}
              className="cc-input !py-2 !text-sm w-full"
            >
              <option value="direct">Direto</option>
              <option value="booking_com">Booking.com</option>
              <option value="airbnb">Airbnb</option>
              <option value="expedia">Expedia</option>
              <option value="walk_in">Walk-in</option>
              <option value="phone">Telefone</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
            </select>
          </div>

          <div>
            <label className="cc-label">{t('res.specialRequests')}</label>
            <textarea
              value={form.specialRequests}
              onChange={(e) => setForm(p => ({ ...p, specialRequests: e.target.value }))}
              rows={2}
              className="cc-input !py-2 !text-sm w-full resize-none"
            />
          </div>
        </div>

        {ready && (
          <div className="mt-5 rounded-[14px] border border-bone-300 bg-bone-50/70 dark:bg-ink-700/30 p-4" aria-live="polite">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="kicker inline-flex items-center gap-1.5">
                <Receipt size={12} strokeWidth={1.5} />
                {tt('res.quote', 'Cotação')}
              </span>
              {quoting && <span className="mono-label !text-[10px]">{tt('res.quoting', 'calculando')}</span>}
            </div>
            {!quote ? (
              <div className="h-10 rounded-[10px] skeleton-shimmer bg-bone-200" />
            ) : (
              <>
                {(quote.rooms ?? []).map(r => (
                  <div key={r.index} className="flex items-center justify-between gap-3 text-[13px] py-0.5">
                    <span className="text-ink-600 truncate">
                      {r.room_type_name}{r.room_number ? ` · ${r.room_number}` : ''} · {quote.nights} {quote.nights === 1 ? tt('res.night', 'noite') : tt('res.nights', 'noites')}
                      {r.contract_applied && <span className="ml-1.5 mono-label !text-[10px] !text-sage-600">{tt('res.contractRate', 'tarifa acordo')}</span>}
                    </span>
                    <span className="font-mono tabular-nums text-ink-700">{brl(r.subtotal)}</span>
                  </div>
                ))}
                {quote.totals && quote.totals.tax_amount > 0 && (
                  <div className="flex items-center justify-between gap-3 text-[12px] text-ink-500 py-0.5">
                    <span>
                      {[
                        quote.totals.iss_added > 0 ? `ISS ${quote.taxes?.iss_rate ?? ''}%` : null,
                        quote.totals.service_fee > 0 ? `${tt('res.serviceFee', 'Taxa de serviço')} ${quote.taxes?.service_fee_rate ?? ''}%` : null,
                        quote.totals.tourism_tax > 0 ? (quote.taxes?.tourism_tax_label ?? tt('res.tourismTax', 'Taxa de turismo')) : null,
                      ].filter(Boolean).join(' · ')}
                    </span>
                    <span className="font-mono tabular-nums">{brl(quote.totals.tax_amount)}</span>
                  </div>
                )}
                {quote.totals && (
                  <div className="flex items-center justify-between gap-3 mt-1.5 pt-1.5 border-t border-bone-200">
                    <span className="kicker !text-[10px]">{tt('res.total', 'Total')}</span>
                    <span className="font-display text-[20px] text-ink-700 tabular-nums">{brl(quote.totals.total)}</span>
                  </div>
                )}
                {quote.totals && quote.totals.iss_included > 0 && (
                  <p className="mono-label !text-[10px] mt-1">ISS {quote.taxes?.iss_rate}% {tt('res.issIncluded', 'incluso')} · {brl(quote.totals.iss_included)}</p>
                )}
                {quote.contract?.applied && (
                  <p className="text-[11px] text-sage-700 mt-1.5">
                    {tt('res.contractApplied', 'Contrato aplicado')}: {quote.contract.code} · {quote.contract.account_name}
                  </p>
                )}
                {[...(quote.errors ?? []), ...(quote.warnings ?? [])].slice(0, 4).map((e, i) => {
                  const isError = (quote.errors ?? []).includes(e)
                  const released = isError && form.overrideRestrictions && canOverride && OVERRIDABLE.has(e.code)
                  return (
                    <p key={`${e.code}-${i}`} className={cn(
                      'text-[12px] mt-1.5 flex items-start gap-1.5',
                      isError && !released ? 'text-status-alert-text' : 'text-status-attention-text',
                    )}>
                      <AlertTriangle size={12} strokeWidth={1.5} className="shrink-0 mt-0.5" />
                      {e.message}
                    </p>
                  )
                })}
                {overridable && (
                  <label className="mt-2.5 flex items-center gap-2 text-[12px] text-ink-600">
                    <input
                      type="checkbox"
                      checked={form.overrideRestrictions}
                      onChange={(e) => setForm(p => ({ ...p, overrideRestrictions: e.target.checked }))}
                    />
                    {tt('res.overrideRestrictions', 'Passar por cima das restrições de venda (gerente)')}
                  </label>
                )}
              </>
            )}
          </div>
        )}

        {form.waitlistId && (
          <p className="mono-label !text-[10px] mt-3">{tt('res.fromWaitlist', 'Origem · lista de espera')}</p>
        )}

        <div className="flex gap-2 mt-5">
          <button onClick={onClose} className="cc-btn-secondary flex-1" disabled={saving}>
            {t('common.cancel')}
          </button>
          <button
            onClick={onSave}
            className="cc-btn-primary flex-1"
            disabled={!canSave}
          >
            {saving ? t('common.saving') : t('res.create')}
          </button>
        </div>
      </div>
    </div>
  )
}
