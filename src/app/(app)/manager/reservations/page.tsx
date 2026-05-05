'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Calendar, Plus, X, User, LogIn, LogOut, Ban, Zap,
  Users as UsersIcon, BedDouble, Globe, Phone, Heart, EyeOff, Lock,
} from 'lucide-react'
import { displayPhone, defaultMessageFor } from '@/lib/whatsapp'
import { translateRpcError } from '@/lib/rpc-errors'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { WhatsAppButton } from '@/components/shared/WhatsAppButton'
import {
  reservationMapper, reservationItemMapper, roomTypeMapper,
  roomMapper, ratePlanMapper, rateMapper, hotelGuestMapper,
} from '@/lib/db-mappers'
import { emitClientEvent } from '@/lib/client-events'
import type {
  Reservation, ReservationItem, RoomType, Room, RatePlan, Rate,
  HotelGuest, ReservationChannel, NightlyBreakdown, GuestDocumentType,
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
  // Group booking: quartos adicionais que compartilham dates/guest
  // mas têm seu próprio room_type/room/capacidade. Cada um gera um
  // reservation_item extra. Mantidos simples aqui — split-folio /
  // datas distintas ficam pra iterações futuras.
  extraRooms: ExtraRoom[]
}

type ExtraRoom = {
  roomTypeId: string
  roomId: string
  adults: string
  children: string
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
function diffDays(a: Date, b: Date): number {
  const ms = b.getTime() - a.getTime()
  return Math.max(1, Math.round(ms / (1000 * 60 * 60 * 24)))
}

function statusBadge(status: Reservation['status']): { label: string; cls: string } {
  const map: Record<Reservation['status'], { label: string; cls: string }> = {
    tentative:   { label: 'Pendente',   cls: 'bg-sand-100 text-ink-700 border border-sand-200' },
    confirmed:   { label: 'Confirmada', cls: 'bg-sage-50 text-sage-800 border border-sage-200' },
    checked_in:  { label: 'Hospedada',  cls: 'bg-sage-200 text-sage-900 border border-sage-300' },
    checked_out: { label: 'Encerrada',  cls: 'bg-bone-100 text-ink-600 border border-bone-300' },
    cancelled:   { label: 'Cancelada',  cls: 'bg-status-alert-soft text-status-alert-text border border-status-alert-border' },
    no_show:     { label: 'No-show',    cls: 'bg-status-attention-soft text-status-attention-text border border-status-attention-border' },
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
    extraRooms: [],
  }
}

export default function ReservationsPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<View>('list')
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [items, setItems] = useState<ReservationItem[]>([])
  const [rooms, setRooms] = useState<Room[]>([])
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  const [plans, setPlans] = useState<RatePlan[]>([])
  const [rates, setRates] = useState<Rate[]>([])
  const [guests, setGuests] = useState<HotelGuest[]>([])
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
    // Auth precisa estar resolvido — sem session, RLS filtra tudo e a
    // página vira um shell vazio até o usuário dar F5.
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoading(true)
    const horizonEnd = toYmd(addDays(today, 60))
    const horizonStart = toYmd(addDays(today, -30))
    const [resRes, itemsRes, roomsRes, typesRes, plansRes, ratesRes, guestsRes] = await Promise.all([
      supabase.from('reservations').select('*').eq('property_id', propertyId)
        .gte('check_in_date', horizonStart)
        .order('check_in_date'),
      supabase.from('reservation_items').select('*').eq('property_id', propertyId)
        .gte('check_in_date', horizonStart),
      supabase.from('rooms').select('*').eq('property_id', propertyId).eq('active', true).order('number'),
      supabase.from('room_types').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
      supabase.from('rate_plans').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
      supabase.from('rates').select('*').eq('property_id', propertyId)
        .gte('date', todayYmd()).lt('date', horizonEnd),
      supabase.from('hotel_guests').select('*').eq('property_id', propertyId).order('full_name'),
    ])
    if (resRes.error) toast.error(resRes.error.message)
    setReservations((resRes.data ?? []).map(reservationMapper.fromDb))
    setItems((itemsRes.data ?? []).map(reservationItemMapper.fromDb))
    setRooms((roomsRes.data ?? []).map(roomMapper.fromDb))
    setRoomTypes((typesRes.data ?? []).map(roomTypeMapper.fromDb))
    setPlans((plansRes.data ?? []).map(ratePlanMapper.fromDb))
    setRates((ratesRes.data ?? []).map(rateMapper.fromDb))
    setGuests((guestsRes.data ?? []).map(hotelGuestMapper.fromDb))
    setLoading(false)
  }, [propertyId, today])

  usePageBootstrap(load, setLoading)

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

  const computeQuote = (typeId: string, planId: string, checkIn: Date, checkOut: Date) => {
    const breakdown: NightlyBreakdown[] = []
    let subtotal = 0
    for (let d = new Date(checkIn); d < checkOut; d = addDays(d, 1)) {
      const r = rates.find(x => x.ratePlanId === planId && x.roomTypeId === typeId && toYmd(x.date) === toYmd(d))
      const price = r?.price ?? roomTypes.find(rt => rt.id === typeId)?.defaultPrice ?? 0
      breakdown.push({ date: toYmd(d), price })
      subtotal += price
    }
    return { subtotal, breakdown }
  }

  const handleCreate = async () => {
    if (!propertyId) return
    if (!form.guestName.trim()) { toast.error(t('res.fillGuestName')); return }
    if (!form.roomTypeId) { toast.error(t('res.pickRoomType')); return }
    const checkIn = new Date(form.checkIn + 'T00:00:00')
    const checkOut = new Date(form.checkOut + 'T00:00:00')
    if (checkOut <= checkIn) { toast.error(t('res.invalidDates')); return }

    setSaving(true)

    // 1. Upsert or create guest
    let guestId = form.guestId
    if (!guestId) {
      guestId = `hg-${Date.now()}`
      const docCountry =
        form.guestDocType === 'cpf' || form.guestDocType === 'rg' || form.guestDocType === 'cnpj'
          ? 'BR'
          : form.guestDocType === 'passport' || form.guestDocType === 'foreign_id'
            ? 'XX' // unknown foreign country — user can edit later
            : 'BR'
      const { error: gErr } = await supabase.from('hotel_guests').insert({
        id: guestId,
        property_id: propertyId,
        full_name: form.guestName.trim(),
        email: form.guestEmail.trim() || null,
        phone: form.guestPhone.trim() || null,
        document_type: form.guestDoc.trim() ? form.guestDocType : null,
        document_number: form.guestDoc.trim() || null,
        document_country: docCountry,
        country: docCountry === 'XX' ? 'XX' : 'BR',
        marketing_opt_in: false,
        fnrh_sent: false,
      })
      if (gErr) { toast.error(gErr.message); setSaving(false); return }
      emitClientEvent({
        type: 'guest.registered',
        entityType: 'hotel_guest', entityId: guestId, propertyId,
        payload: { fullName: form.guestName.trim(), actorId: currentUser?.id },
      })
    }

    // 2. Quote do quarto principal + soma por cada extra (group booking)
    const { subtotal: mainSubtotal, breakdown: mainBreakdown } =
      computeQuote(form.roomTypeId, form.ratePlanId, checkIn, checkOut)
    const nights = diffDays(checkIn, checkOut)

    // Quotes dos quartos extras + total consolidado
    const extraQuotes = form.extraRooms.map(er => ({
      ...er,
      ...computeQuote(er.roomTypeId, form.ratePlanId, checkIn, checkOut),
    }))
    const extrasSubtotal = extraQuotes.reduce((s, q) => s + q.subtotal, 0)
    const subtotal = mainSubtotal + extrasSubtotal
    const totalAdults = (parseInt(form.adults, 10) || 1)
      + extraQuotes.reduce((s, q) => s + (parseInt(q.adults, 10) || 1), 0)
    const totalChildren = (parseInt(form.children, 10) || 0)
      + extraQuotes.reduce((s, q) => s + (parseInt(q.children, 10) || 0), 0)

    // 3. Create reservation (soma ocupação de todos os quartos)
    const resId = `res-${Date.now()}`
    const confirmationCode = `HC${Date.now().toString(36).toUpperCase().slice(-6)}`
    const { error: rErr } = await supabase.from('reservations').insert({
      id: resId,
      property_id: propertyId,
      confirmation_code: confirmationCode,
      channel: form.channel,
      status: 'confirmed',
      primary_guest_id: guestId,
      check_in_date: toYmd(checkIn),
      check_out_date: toYmd(checkOut),
      nights,
      adults: totalAdults,
      children: totalChildren,
      currency: 'BRL',
      subtotal_amount: subtotal,
      tax_amount: 0,
      extras_amount: 0,
      discount_amount: 0,
      total_amount: subtotal,
      payment_status: 'unpaid',
      special_requests: form.specialRequests.trim() || null,
      source_metadata: form.extraRooms.length > 0 ? { group: true, extraRooms: form.extraRooms.length } : {},
      confirmed_at: new Date().toISOString(),
    })
    if (rErr) { toast.error(rErr.message); setSaving(false); return }

    // 4. Create reservation_item principal — if a specific room was picked, assign it now
    const itemId = `ri-${Date.now()}`
    const pickedRoomId = form.roomId || null
    const { error: iErr } = await supabase.from('reservation_items').insert({
      id: itemId,
      reservation_id: resId,
      property_id: propertyId,
      room_type_id: form.roomTypeId,
      room_id: pickedRoomId,
      rate_plan_id: form.ratePlanId || null,
      check_in_date: toYmd(checkIn),
      check_out_date: toYmd(checkOut),
      nights,
      adults: parseInt(form.adults, 10) || 1,
      children: parseInt(form.children, 10) || 0,
      rate_amount: mainSubtotal,
      tax_amount: 0,
      extras_amount: 0,
      discount_amount: 0,
      total_amount: mainSubtotal,
      nightly_breakdown: mainBreakdown,
      status: pickedRoomId ? 'assigned' : 'pending',
    })
    if (iErr) { toast.error(iErr.message); setSaving(false); return }

    // 4b. Se quarto principal foi escolhido, marca como reservado
    if (pickedRoomId) {
      await supabase.from('rooms').update({ status: 'reserved' }).eq('id', pickedRoomId)
      emitClientEvent({
        type: 'room.assigned',
        entityType: 'reservation_item', entityId: itemId, propertyId,
        payload: { reservationId: resId, roomId: pickedRoomId, actorId: currentUser?.id },
      })
    }

    // 4c. Group booking — cria um reservation_item pra cada quarto extra.
    // Cada item aponta pra mesma reservation_id. O folio é único (criado
    // logo abaixo) e agrega tudo; split depois se o cliente quiser separar.
    for (let idx = 0; idx < extraQuotes.length; idx++) {
      const er = extraQuotes[idx]
      const exItemId = `ri-${Date.now()}-ex${idx + 1}`
      const exRoomId = er.roomId || null
      const { error: exErr } = await supabase.from('reservation_items').insert({
        id: exItemId,
        reservation_id: resId,
        property_id: propertyId,
        room_type_id: er.roomTypeId,
        room_id: exRoomId,
        rate_plan_id: form.ratePlanId || null,
        check_in_date: toYmd(checkIn),
        check_out_date: toYmd(checkOut),
        nights,
        adults: parseInt(er.adults, 10) || 1,
        children: parseInt(er.children, 10) || 0,
        rate_amount: er.subtotal,
        tax_amount: 0,
        extras_amount: 0,
        discount_amount: 0,
        total_amount: er.subtotal,
        nightly_breakdown: er.breakdown,
        status: exRoomId ? 'assigned' : 'pending',
      })
      if (exErr) {
        // Overbooking (23P01) ou outro: a reservation principal já foi criada,
        // mas falha aqui deixa o grupo incompleto. Usuário é avisado e pode
        // re-tentar na detalhe.
        toast.error(`Quarto extra ${idx + 1}: ${exErr.message}`)
        setSaving(false); return
      }
      if (exRoomId) {
        await supabase.from('rooms').update({ status: 'reserved' }).eq('id', exRoomId)
        emitClientEvent({
          type: 'room.assigned',
          entityType: 'reservation_item', entityId: exItemId, propertyId,
          payload: { reservationId: resId, roomId: exRoomId, actorId: currentUser?.id },
        })
      }
    }

    // 5. Link guest_stay (só do titular no quarto principal;
    //    acompanhantes podem ser adicionados manualmente depois)
    await supabase.from('guest_stays').insert({
      id: `gs-${Date.now()}`,
      hotel_guest_id: guestId,
      reservation_item_id: itemId,
      property_id: propertyId,
      is_primary: true,
    })

    // 6. Open folio — ALWAYS starts zeroed. Nightly room charges are posted
    //    at check-in (or on reservation confirmation for prepaid OTAs).
    //    This keeps the ledger in sync with the balance.
    const folioId = `fo-${Date.now()}`
    await supabase.from('folios').insert({
      id: folioId,
      property_id: propertyId,
      reservation_id: resId,
      reservation_item_id: itemId,
      primary_guest_id: guestId,
      status: 'open',
      currency: 'BRL',
      total_charges: 0,
      total_payments: 0,
      balance: 0,
    })
    emitClientEvent({
      type: 'folio.opened',
      entityType: 'folio', entityId: folioId, propertyId,
      payload: { reservationId: resId, actorId: currentUser?.id },
    })

    emitClientEvent({
      type: 'reservation.created',
      entityType: 'reservation', entityId: resId, propertyId,
      payload: {
        confirmationCode, channel: form.channel,
        checkIn: toYmd(checkIn), checkOut: toYmd(checkOut),
        total: subtotal, actorId: currentUser?.id,
      },
    })

    toast.success(`${t('res.created')}: ${confirmationCode}`)
    setShowForm(false); setForm(defaultForm()); setSaving(false)
    await load()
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

    setSaving(true)
    const { data, error } = await supabase.rpc('walk_in_reservation', {
      p_property_id:     propertyId,
      p_room_id:         walkInForm.roomId,
      p_guest_id:        walkInForm.guestId || null,
      p_guest_full_name: walkInForm.guestName.trim() || null,
      p_guest_document:  walkInForm.guestDoc.trim() || null,
      p_guest_doc_type:  walkInForm.guestDocType,
      p_guest_email:     walkInForm.guestEmail.trim() || null,
      p_guest_phone:     walkInForm.guestPhone.trim() || null,
      p_check_in_date:   walkInForm.checkIn,
      p_check_out_date:  walkInForm.checkOut,
      p_adults:          adults,
      p_children:        children,
    })
    if (error) {
      // Helper compartilhado faz match dos RAISE EXCEPTION em inglês
      // do banco e devolve a string PT/EN/ES correspondente.
      toast.error(translateRpcError(error, t))
      setSaving(false); return
    }

    const result = data as {
      reservationId: string; confirmationCode: string; folioId: string;
      guestId: string; postedNights: number;
    }

    // Event bridge — 3 separate events so every listener picks up the
    // right granularity (created → confirmed → checked_in).
    emitClientEvent({
      type: 'reservation.created',
      entityType: 'reservation', entityId: result.reservationId, propertyId,
      payload: {
        channel: 'walk_in',
        confirmationCode: result.confirmationCode,
        guestId: result.guestId,
        roomId: walkInForm.roomId,
        actorId: currentUser?.id,
      },
    })
    emitClientEvent({
      type: 'reservation.checked_in',
      entityType: 'reservation', entityId: result.reservationId, propertyId,
      payload: {
        roomId: walkInForm.roomId,
        postedNights: result.postedNights,
        source: 'walk_in',
        actorId: currentUser?.id,
      },
    })

    toast.success(`${t('res.walkInDone')} · ${result.confirmationCode}`)
    setShowWalkIn(false); setSaving(false)
    await load()
  }

  return (
    <div className="page-enter">
      <Header title={t('res.title')} />

      <div className="px-6 md:px-10 py-6 max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-3xl text-ink-700">{t('res.title')}</h1>
            <p className="text-sm text-ink-500 mt-1">{t('res.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={openWalkIn} className="cc-btn-ghost inline-flex items-center gap-2">
              <Zap size={16} strokeWidth={1.5} />
              {t('res.walkIn')}
            </button>
            <button onClick={openCreate} className="cc-btn-primary inline-flex items-center gap-2">
              <Plus size={16} strokeWidth={1.5} />
              {t('res.new')}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between mb-4">
          <div className="flex gap-1 p-1 bg-sand-100 rounded-lg">
            <button
              onClick={() => setView('list')}
              className={cn(
                'px-3 py-1.5 text-xs rounded transition',
                view === 'list' ? 'bg-bone-50 text-ink-700 shadow-sm' : 'text-ink-500',
              )}
            >
              {t('res.viewList')}
            </button>
            <button
              onClick={() => setView('timeline')}
              className={cn(
                'px-3 py-1.5 text-xs rounded transition',
                view === 'timeline' ? 'bg-bone-50 text-ink-700 shadow-sm' : 'text-ink-500',
              )}
            >
              {t('res.viewTimeline')}
            </button>
          </div>
          {view === 'list' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as Reservation['status'] | 'all')}
              className="cc-input !py-1.5 !text-xs"
            >
              <option value="all">{t('res.filterAll')}</option>
              <option value="tentative">{t('res.status.tentative')}</option>
              <option value="confirmed">{t('res.status.confirmed')}</option>
              <option value="checked_in">{t('res.status.checked_in')}</option>
              <option value="checked_out">{t('res.status.checked_out')}</option>
              <option value="cancelled">{t('res.status.cancelled')}</option>
            </select>
          )}
        </div>

        {loading ? (
          <div className="card-luxury p-10 text-center text-sm text-ink-500">{t('common.loading')}</div>
        ) : view === 'list' ? (
          filtered.length === 0 ? (
            <EmptyState
              icon={<Calendar size={24} strokeWidth={1.5} />}
              title={t('res.empty')}
              description={t('res.emptyDesc')}
            />
          ) : (
            <div className="card-luxury divide-y divide-cc-border">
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
                    className="block p-4 hover:bg-sand-50 transition"
                  >
                    <div className="flex items-start gap-4">
                      {/* Avatar — gradient sage com inicial. Pra futuro:
                          se hotel_guests.photo_url existir, troca pra <img>. */}
                      <div className="w-11 h-11 rounded-full bg-gradient-to-br from-sage-200 to-sage-400 text-sage-900 flex items-center justify-center font-display text-lg shrink-0 shadow-sm">
                        {g ? g.fullName.charAt(0).toUpperCase() : '?'}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-medium text-ink-700">
                            {g?.isIncognito ? '— oculto —' : (g?.fullName ?? t('res.noGuest'))}
                          </p>
                          <span className={cn('text-[10px] px-2 py-0.5 rounded-full font-medium', badge.cls)}>
                            {badge.label}
                          </span>
                          {g?.isHabitue && (
                            <span
                              className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-clay-50 text-clay-700 border border-clay-200"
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
                          <span className="text-xs text-ink-400 font-mono">{r.confirmationCode}</span>
                        </div>

                        {/* Linha 1 — datas + ocupação + tipo de quarto + canal,
                            todos com ícones discretos pra ficar legível mesmo
                            sem hover. */}
                        <div className="text-xs text-ink-500 mt-1.5 flex items-center gap-x-4 gap-y-1 flex-wrap">
                          <span className="inline-flex items-center gap-1">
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
                          <div className="text-sm font-medium text-ink-700 tabular-nums">
                            R$ {r.totalAmount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                          </div>
                        )}
                        <div className="text-[10px] text-ink-400">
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
                <tr className="border-b border-cc-border">
                  <th className="text-left p-3 font-medium text-ink-500 sticky left-0 bg-bone-50 z-10 min-w-[120px]">
                    {t('res.room')}
                  </th>
                  {days.map(d => (
                    <th key={toYmd(d)} className="p-2 font-medium text-ink-500 whitespace-nowrap min-w-[44px]">
                      <div className="text-[10px] text-ink-400">{d.toLocaleDateString(getBcpLocaleNow(), { weekday: 'narrow' })}</div>
                      <div>{d.getDate()}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {timelineRows.map(row => (
                  <tr key={row.room.id} className="border-b border-cc-border last:border-0 relative">
                    <td className="p-2 sticky left-0 bg-bone-50 z-10">
                      <div className="text-ink-700 font-medium">{row.room.number}</div>
                      <div className="text-[10px] text-ink-400">
                        {roomTypes.find(rt => rt.id === row.room.roomTypeId)?.code}
                      </div>
                    </td>
                    {days.map((d, di) => {
                      const occupying = row.items.find(({ item }) =>
                        d >= item.checkInDate && d < item.checkOutDate,
                      )
                      if (!occupying) {
                        return <td key={toYmd(d)} className="h-10 border-l border-cc-border/50"></td>
                      }
                      const g = occupying.res.primaryGuestId ? guestById.get(occupying.res.primaryGuestId) : null
                      const isStart = toYmd(d) === toYmd(occupying.item.checkInDate)
                      const bg = occupying.res.status === 'checked_in' ? 'bg-sage-600' : 'bg-sage-400'
                      return (
                        <td key={toYmd(d)} className="h-10 border-l border-cc-border/50 p-0 relative">
                          <Link
                            href={`/manager/reservations/${occupying.res.id}`}
                            className={cn('absolute inset-0.5 rounded text-[10px] text-bone-50 px-1 flex items-center overflow-hidden', bg)}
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
                    <td colSpan={days.length + 1} className="p-8 text-center text-ink-500">
                      {t('res.noRooms')}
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
          saving={saving}
          onClose={() => setShowForm(false)}
          onSave={handleCreate}
        />
      )}

      {showWalkIn && (
        <div className="fixed inset-0 bg-ink-900/55 backdrop-blur-md z-50 flex items-end md:items-center justify-center">
          <div className="bg-bone-50 w-full md:max-w-lg md:rounded-2xl rounded-t-2xl p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl text-ink-700">{t('res.walkInTitle')}</h2>
              <button onClick={() => setShowWalkIn(false)} className="text-ink-400 hover:text-ink-600">
                <X size={20} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-xs text-ink-500 mb-4">{t('res.walkInDesc')}</p>

            {/* Guest picker — existing OR new (simple radio-like toggle via select) */}
            <div className="mb-3">
              <label className="text-xs text-ink-500 mb-1 block">{t('res.guest')}</label>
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
              <div className="mb-3 space-y-2 border-l-2 border-sand-200 pl-3">
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">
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
                    <label className="text-[11px] text-ink-500 mb-1 block">Documento</label>
                    <input
                      value={walkInForm.guestDoc}
                      onChange={(e) => setWalkInForm(p => ({ ...p, guestDoc: e.target.value }))}
                      className="cc-input !py-1.5 !text-sm w-full"
                      placeholder="CPF / passaporte"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-ink-500 mb-1 block">Tipo</label>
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
                    <label className="text-[11px] text-ink-500 mb-1 block">E-mail</label>
                    <input
                      type="email"
                      value={walkInForm.guestEmail}
                      onChange={(e) => setWalkInForm(p => ({ ...p, guestEmail: e.target.value }))}
                      className="cc-input !py-1.5 !text-sm w-full"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-ink-500 mb-1 block">Telefone</label>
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
              <label className="text-xs text-ink-500 mb-1 block">{t('res.room')} *</label>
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
                <p className="text-[10px] text-status-attention mt-1">{t('res.walkInNoRoom')}</p>
              )}
            </div>

            {/* Dates + occupancy */}
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <label className="text-xs text-ink-500 mb-1 block">{t('res.editCheckIn')}</label>
                <input
                  type="date"
                  value={walkInForm.checkIn}
                  onChange={(e) => setWalkInForm(p => ({ ...p, checkIn: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div>
                <label className="text-xs text-ink-500 mb-1 block">{t('res.editCheckOut')}</label>
                <input
                  type="date"
                  value={walkInForm.checkOut}
                  onChange={(e) => setWalkInForm(p => ({ ...p, checkOut: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div>
                <label className="text-xs text-ink-500 mb-1 block">{t('res.editAdults')}</label>
                <input
                  type="number"
                  min="1"
                  value={walkInForm.adults}
                  onChange={(e) => setWalkInForm(p => ({ ...p, adults: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div>
                <label className="text-xs text-ink-500 mb-1 block">{t('res.editChildren')}</label>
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
              <button onClick={() => setShowWalkIn(false)} className="cc-btn-ghost flex-1" disabled={saving}>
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
    <div className="card-luxury p-3 flex items-center gap-3">
      <div className="w-9 h-9 rounded-lg bg-sand-100 text-ink-500 flex items-center justify-center shrink-0">
        <Icon size={16} strokeWidth={1.5} />
      </div>
      <div>
        <div className="text-2xl font-display text-ink-700 tabular-nums">{value}</div>
        <div className="text-[10px] text-ink-500">{label}</div>
      </div>
    </div>
  )
}

function ReservationForm({
  form, setForm, guests, roomTypes, rooms, items, plans, saving, onClose, onSave,
}: {
  form: ResForm
  setForm: (f: ResForm | ((prev: ResForm) => ResForm)) => void
  guests: HotelGuest[]
  roomTypes: RoomType[]
  rooms: Room[]
  items: ReservationItem[]
  plans: RatePlan[]
  saving: boolean
  onClose: () => void
  onSave: () => void
}) {
  const { t } = useTheme()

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
    <div className="fixed inset-0 bg-ink-900/55 backdrop-blur-md z-50 flex items-end md:items-center justify-center">
      <div className="bg-bone-50 w-full md:max-w-lg md:rounded-2xl rounded-t-2xl p-6 shadow-xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-display text-xl text-ink-700">{t('res.new')}</h2>
          <button onClick={onClose} className="text-ink-400 hover:text-ink-600">
            <X size={20} strokeWidth={1.5} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-xs text-ink-500 mb-1 block">{t('res.guest')}</label>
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
              <label className="text-xs text-ink-500 mb-1 block">{t('res.checkIn')}</label>
              <input
                type="date"
                value={form.checkIn}
                onChange={(e) => setForm(p => ({ ...p, checkIn: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
              />
            </div>
            <div>
              <label className="text-xs text-ink-500 mb-1 block">{t('res.checkOut')}</label>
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
              <label className="text-xs text-ink-500 mb-1 block">{t('res.adults')}</label>
              <input
                type="number" min="1"
                value={form.adults}
                onChange={(e) => setForm(p => ({ ...p, adults: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
              />
            </div>
            <div>
              <label className="text-xs text-ink-500 mb-1 block">{t('res.children')}</label>
              <input
                type="number" min="0"
                value={form.children}
                onChange={(e) => setForm(p => ({ ...p, children: e.target.value }))}
                className="cc-input !py-2 !text-sm w-full"
              />
            </div>
          </div>

          <div>
            <label className="text-xs text-ink-500 mb-1 block">{t('res.roomType')}</label>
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
              <label className="text-xs text-ink-500 mb-1 block">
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
                <p className="text-[10px] text-status-attention mt-1">{t('res.noRoomsAvailable')}</p>
              )}
            </div>
          )}

          {/* Group booking — quartos adicionais. Mesmos check-in/out. */}
          {form.roomTypeId && (
            <div className="border-t border-cc-border pt-3">
              {form.extraRooms.length > 0 && (
                <div className="space-y-3 mb-3">
                  <div className="text-xs text-ink-500 uppercase tracking-wider">
                    {t('res.extraRooms')} · {form.extraRooms.length}
                  </div>
                  {form.extraRooms.map((er, idx) => {
                    const compatibleRooms = rooms.filter(r =>
                      r.roomTypeId === er.roomTypeId &&
                      r.status !== 'maintenance' &&
                      r.status !== 'out_of_order'
                    )
                    return (
                      <div key={idx} className="p-3 border border-cc-border rounded-lg space-y-2">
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
                            className="text-[11px] text-status-alert hover:underline inline-flex items-center gap-0.5"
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
                            <label className="text-[10px] text-ink-400">{t('res.editAdults')}</label>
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
                            <label className="text-[10px] text-ink-400">{t('res.editChildren')}</label>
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
                className="text-xs text-sage-600 hover:text-sage-700 inline-flex items-center gap-1"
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
            <label className="text-xs text-ink-500 mb-1 block">{t('res.ratePlan')}</label>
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
            <label className="text-xs text-ink-500 mb-1 block">{t('res.channel')}</label>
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
            <label className="text-xs text-ink-500 mb-1 block">{t('res.specialRequests')}</label>
            <textarea
              value={form.specialRequests}
              onChange={(e) => setForm(p => ({ ...p, specialRequests: e.target.value }))}
              rows={2}
              className="cc-input !py-2 !text-sm w-full resize-none"
            />
          </div>
        </div>

        <div className="flex gap-2 mt-6">
          <button onClick={onClose} className="cc-btn-ghost flex-1" disabled={saving}>
            {t('common.cancel')}
          </button>
          <button
            onClick={onSave}
            className="cc-btn-primary flex-1"
            disabled={saving || !form.guestName.trim() || !form.roomTypeId}
          >
            {saving ? t('common.saving') : t('res.create')}
          </button>
        </div>
      </div>
    </div>
  )
}
