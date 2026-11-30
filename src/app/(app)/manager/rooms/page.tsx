'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BedDouble, Plus, X, Layers, AlertTriangle, Sparkles, Wrench,
  User, Calendar, ChevronRight, Save, Lock, Unlock, Move,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import {
  roomMapper, roomTypeMapper, reservationMapper,
  reservationItemMapper, hotelGuestMapper,
} from '@/lib/db-mappers'
import { emitClientEvent } from '@/lib/client-events'
import type {
  Room, RoomType, RoomStatus, HousekeepingStatus,
  Reservation, ReservationItem, HotelGuest,
} from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { RoomCalendar } from '@/components/rooms/RoomCalendar'

type TypeForm = {
  code: string
  name: string
  description: string
  maxOccupancy: string
  maxAdults: string
  maxChildren: string
  defaultPrice: string
}

type RoomForm = {
  number: string
  floor: string
  roomTypeId: string
}

const emptyTypeForm: TypeForm = {
  code: '', name: '', description: '',
  maxOccupancy: '2', maxAdults: '2', maxChildren: '0',
  defaultPrice: '',
}

const emptyRoomForm: RoomForm = { number: '', floor: '', roomTypeId: '' }

const statusDot: Record<RoomStatus, string> = {
  available: 'bg-status-ok',
  occupied: 'bg-sage-600',
  reserved: 'bg-status-attention',
  cleaning: 'bg-status-attention',
  maintenance: 'bg-status-alert',
  out_of_order: 'bg-ink-400',
}

export default function RoomsPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { loading: authLoading, currentUser } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [rooms, setRooms] = useState<Room[]>([])
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  // Dados pra reservations/guests — usados nos modais de detalhe
  // pra mostrar hóspede atual e próxima reserva do quarto.
  const [activeReservations, setActiveReservations] = useState<Reservation[]>([])
  const [activeItems, setActiveItems] = useState<ReservationItem[]>([])
  const [guestById, setGuestById] = useState<Map<string, HotelGuest>>(new Map())
  const [showTypeForm, setShowTypeForm] = useState(false)
  const [showRoomForm, setShowRoomForm] = useState(false)
  const [typeForm, setTypeForm] = useState<TypeForm>(emptyTypeForm)
  const [roomForm, setRoomForm] = useState<RoomForm>(emptyRoomForm)
  const [saving, setSaving] = useState(false)
  // Room detail modal state
  const [detailRoomId, setDetailRoomId] = useState<string | null>(null)
  // Type detail modal state
  const [detailTypeId, setDetailTypeId] = useState<string | null>(null)
  const [typeEditForm, setTypeEditForm] = useState<TypeForm | null>(null)
  // Round C1 — bloqueios de UH
  const [showBlockModal, setShowBlockModal] = useState<string | null>(null)
  const [blockForm, setBlockForm] = useState({
    start_date: new Date().toISOString().slice(0, 10),
    end_date: new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10),
    kind: 'maintenance',
    reason: '',
    notes: '',
  })
  const [activeBlocks, setActiveBlocks] = useState<Array<{
    id: string; room_id: string; start_date: string; end_date: string;
    kind: string; reason: string;
  }>>([])
  // Round C3 — move all guests
  const [showMoveAll, setShowMoveAll] = useState<string | null>(null)
  const [moveAllTarget, setMoveAllTarget] = useState('')
  const [busyOp, setBusyOp] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoading(true)

    // Horizon: reservas que cruzam hoje (atual) OU começam nos próximos
    // 60 dias (próxima). Ajuda os modais de detalhe a mostrar rapidamente
    // quem está no quarto e quem vem depois.
    const todayStr = new Date().toISOString().slice(0, 10)
    const futureStr = new Date(Date.now() + 60 * 24 * 3600_000).toISOString().slice(0, 10)

    const [typesRes, roomsRes, resRes, itemsRes, guestsRes] = await Promise.all([
      supabase.from('room_types').select('*').eq('property_id', propertyId).order('display_order'),
      supabase.from('rooms').select('*').eq('property_id', propertyId).order('number'),
      supabase.from('reservations').select('*')
        .eq('property_id', propertyId)
        .in('status', ['tentative', 'confirmed', 'checked_in'])
        .lte('check_in_date', futureStr)
        .gte('check_out_date', todayStr),
      supabase.from('reservation_items').select('*')
        .eq('property_id', propertyId)
        .lte('check_in_date', futureStr)
        .gte('check_out_date', todayStr),
      supabase.from('hotel_guests').select('*').eq('property_id', propertyId),
    ])
    if (typesRes.error) toast.error(typesRes.error.message)
    if (roomsRes.error) toast.error(roomsRes.error.message)
    setRoomTypes((typesRes.data ?? []).map(roomTypeMapper.fromDb))
    setRooms((roomsRes.data ?? []).map(roomMapper.fromDb))
    setActiveReservations((resRes.data ?? []).map(reservationMapper.fromDb))
    setActiveItems((itemsRes.data ?? []).map(reservationItemMapper.fromDb))
    const gMap = new Map<string, HotelGuest>()
    ;(guestsRes.data ?? []).forEach(g => {
      const guest = hotelGuestMapper.fromDb(g)
      gMap.set(guest.id, guest)
    })
    setGuestById(gMap)

    // Round C1 — bloqueios ativos
    const { data: blocksData } = await supabase.from('room_blocks')
      .select('id, room_id, start_date, end_date, kind, reason')
      .eq('property_id', propertyId)
      .eq('status', 'active')
      .gte('end_date', todayStr)
      .order('start_date')
    setActiveBlocks((blocksData ?? []) as typeof activeBlocks)

    setLoading(false)
  }, [propertyId])

  // Round C1 — bloquear UH
  const submitBlock = async () => {
    if (!showBlockModal) return
    if (!blockForm.reason.trim() || blockForm.reason.trim().length < 3) {
      toast.error('Informe um motivo'); return
    }
    setBusyOp(true)
    const { data, error } = await supabase.rpc('block_room', {
      p_room_id: showBlockModal,
      p_start_date: blockForm.start_date,
      p_end_date: blockForm.end_date,
      p_kind: blockForm.kind,
      p_reason: blockForm.reason.trim(),
      p_notes: blockForm.notes.trim() || null,
    })
    setBusyOp(false)
    if (error) {
      toast.error(error.message.includes('room_has_active_reservations')
        ? 'Quarto tem reservas ativas no período — cancele/mova antes'
        : error.message)
      return
    }
    const result = data as { ok: boolean; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success('Quarto bloqueado')
    setShowBlockModal(null)
    setBlockForm({
      start_date: new Date().toISOString().slice(0, 10),
      end_date: new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10),
      kind: 'maintenance', reason: '', notes: '',
    })
    await load()
  }

  const releaseBlock = async (blockId: string) => {
    if (!confirm('Liberar este bloqueio?')) return
    setBusyOp(true)
    const { error } = await supabase.rpc('unblock_room', { p_block_id: blockId, p_reason: null })
    setBusyOp(false)
    if (error) { toast.error(error.message); return }
    toast.success('Bloqueio liberado')
    await load()
  }

  // Round C3 — mover todos hóspedes do quarto
  const submitMoveAll = async () => {
    if (!showMoveAll || !moveAllTarget) return
    setBusyOp(true)
    const { data, error } = await supabase.rpc('move_all_guests_in_room', {
      p_from_room_id: showMoveAll,
      p_to_room_id: moveAllTarget,
    })
    setBusyOp(false)
    if (error) { toast.error(error.message); return }
    const result = data as { ok: boolean; moved_count?: number; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success(`${result.moved_count ?? 0} hóspede(s) movido(s)`)
    setShowMoveAll(null)
    setMoveAllTarget('')
    await load()
  }

  useEffect(() => {
    load()
  }, [load])

  const typeById = useMemo(() => {
    const m = new Map<string, RoomType>()
    roomTypes.forEach(rt => m.set(rt.id, rt))
    return m
  }, [roomTypes])

  const summary = useMemo(() => {
    const s = { total: rooms.length, available: 0, occupied: 0, dirty: 0, maintenance: 0 }
    for (const r of rooms) {
      if (r.status === 'available') s.available++
      else if (r.status === 'occupied') s.occupied++
      if (r.status === 'maintenance' || r.status === 'out_of_order') s.maintenance++
      if (r.housekeepingStatus === 'dirty') s.dirty++
    }
    return s
  }, [rooms])

  const handleCreateType = async () => {
    if (!propertyId) return
    if (!typeForm.code.trim() || !typeForm.name.trim()) {
      toast.error(t('rooms.typeCode') + ' / ' + t('rooms.typeName'))
      return
    }
    setSaving(true)
    const { error } = await supabase.from('room_types').insert({
      property_id: propertyId,
      code: typeForm.code.trim().toUpperCase(),
      name: typeForm.name.trim(),
      description: typeForm.description.trim() || null,
      max_occupancy: parseInt(typeForm.maxOccupancy) || 2,
      max_adults: parseInt(typeForm.maxAdults) || 2,
      max_children: parseInt(typeForm.maxChildren) || 0,
      default_price: typeForm.defaultPrice ? parseFloat(typeForm.defaultPrice) : null,
      amenities: [],
      photo_urls: [],
      active: true,
      display_order: roomTypes.length,
    })
    setSaving(false)
    if (error) { toast.error(error.message); return }
    toast.success(`"${typeForm.name}" ${t('rooms.save').toLowerCase()}`)
    setTypeForm(emptyTypeForm)
    setShowTypeForm(false)
    load()
  }

  const handleCreateRoom = async () => {
    if (!propertyId) return
    if (!roomForm.number.trim() || !roomForm.roomTypeId) {
      toast.error(t('rooms.number') + ' / ' + t('rooms.roomType'))
      return
    }
    setSaving(true)
    const { error } = await supabase.from('rooms').insert({
      property_id: propertyId,
      room_type_id: roomForm.roomTypeId,
      number: roomForm.number.trim(),
      floor: roomForm.floor.trim() || null,
      status: 'available',
      housekeeping_status: 'clean',
      active: true,
    })
    setSaving(false)
    if (error) { toast.error(error.message); return }
    toast.success(`${t('rooms.number')} ${roomForm.number} ✓`)
    setRoomForm(emptyRoomForm)
    setShowRoomForm(false)
    load()
  }

  // Derived state — reservations mapeadas por room_id pra uso rápido nos modais
  const reservationsByRoom = useMemo(() => {
    const map = new Map<string, { current?: { res: Reservation; item: ReservationItem }; next?: { res: Reservation; item: ReservationItem } }>()
    const today = new Date()
    const todayYmd = today.toISOString().slice(0, 10)
    const resById = new Map(activeReservations.map(r => [r.id, r]))

    for (const item of activeItems) {
      if (!item.roomId) continue
      const res = resById.get(item.reservationId)
      if (!res) continue
      const itemCheckIn = item.checkInDate.toISOString().slice(0, 10)
      const itemCheckOut = item.checkOutDate.toISOString().slice(0, 10)

      const entry = map.get(item.roomId) ?? {}
      // Current: hoje está entre check_in e check_out (exclusive end)
      if (itemCheckIn <= todayYmd && itemCheckOut > todayYmd) {
        entry.current = { res, item }
      } else if (itemCheckIn > todayYmd) {
        // Next: começa no futuro. Mantém a mais próxima.
        if (!entry.next || itemCheckIn < entry.next.item.checkInDate.toISOString().slice(0, 10)) {
          entry.next = { res, item }
        }
      }
      map.set(item.roomId, entry)
    }
    return map
  }, [activeReservations, activeItems])

  // Contagem de quartos por tipo (pro modal de tipo)
  const roomCountByType = useMemo(() => {
    const m = new Map<string, number>()
    rooms.forEach(r => m.set(r.roomTypeId, (m.get(r.roomTypeId) ?? 0) + 1))
    return m
  }, [rooms])

  // ─── Handlers pros modais ───────────────────────────────────────────
  const openRoomDetail = (roomId: string) => setDetailRoomId(roomId)
  const closeRoomDetail = () => setDetailRoomId(null)

  const updateRoomStatus = async (roomId: string, status: RoomStatus) => {
    if (!propertyId) return
    const { error } = await supabase.from('rooms')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', roomId)
    if (error) { toast.error(error.message); return }
    emitClientEvent({
      type: 'room.status_changed',
      entityType: 'room', entityId: roomId, propertyId,
      payload: { status, actorId: currentUser?.id },
    })
    toast.success(t(`rooms.status.${status}` as Parameters<typeof t>[0]))
    load()
  }

  const updateRoomHousekeeping = async (roomId: string, hk: HousekeepingStatus) => {
    if (!propertyId) return
    const { error } = await supabase.from('rooms')
      .update({ housekeeping_status: hk, updated_at: new Date().toISOString() })
      .eq('id', roomId)
    if (error) { toast.error(error.message); return }
    emitClientEvent({
      type: 'room.housekeeping_updated',
      entityType: 'room', entityId: roomId, propertyId,
      payload: { housekeepingStatus: hk, actorId: currentUser?.id },
    })
    toast.success(t(`rooms.hk.${hk}` as Parameters<typeof t>[0]))
    load()
  }

  const openTypeDetail = (typeId: string) => {
    const rt = roomTypes.find(x => x.id === typeId)
    if (!rt) return
    setDetailTypeId(typeId)
    setTypeEditForm({
      code: rt.code,
      name: rt.name,
      description: rt.description ?? '',
      maxOccupancy: String(rt.maxOccupancy ?? 2),
      maxAdults: String(rt.maxAdults ?? 2),
      maxChildren: String(rt.maxChildren ?? 0),
      defaultPrice: rt.defaultPrice != null ? String(rt.defaultPrice) : '',
    })
  }
  const closeTypeDetail = () => { setDetailTypeId(null); setTypeEditForm(null) }

  const saveTypeEdit = async () => {
    if (!propertyId || !detailTypeId || !typeEditForm) return
    setSaving(true)
    const { error } = await supabase.from('room_types').update({
      code: typeEditForm.code.trim().toUpperCase(),
      name: typeEditForm.name.trim(),
      description: typeEditForm.description.trim() || null,
      max_occupancy: parseInt(typeEditForm.maxOccupancy) || 2,
      max_adults: parseInt(typeEditForm.maxAdults) || 2,
      max_children: parseInt(typeEditForm.maxChildren) || 0,
      default_price: typeEditForm.defaultPrice ? parseFloat(typeEditForm.defaultPrice) : null,
      updated_at: new Date().toISOString(),
    }).eq('id', detailTypeId)
    setSaving(false)
    if (error) { toast.error(error.message); return }
    emitClientEvent({
      type: 'room_type.updated',
      entityType: 'room_type', entityId: detailTypeId, propertyId,
      payload: { actorId: currentUser?.id },
    })
    toast.success(`"${typeEditForm.name.trim()}" ${t('rooms.save').toLowerCase()}`)
    closeTypeDetail()
    load()
  }

  const hasTypes = roomTypes.length > 0
  const hasRooms = rooms.length > 0

  return (
    <div className="min-h-screen">
      <Header title={t('rooms.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              {t('rooms.title')}
            </h1>
            <p className="text-[13px] text-cc-text-muted">{t('rooms.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowTypeForm(true)}
              className="flex items-center gap-2 bg-white border border-bone-200 hover:border-sage-400 text-ink-600 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors"
            >
              <Layers size={16} strokeWidth={1.5} />
              <span className="hidden sm:inline">{t('rooms.newType')}</span>
            </button>
            <button
              onClick={() => { if (!hasTypes) { toast.error(t('rooms.empty.typesFirst')); return } setShowRoomForm(true) }}
              className="cc-btn-primary"
            >
              <Plus size={16} strokeWidth={1.5} />
              <span className="hidden sm:inline">{t('rooms.newRoom')}</span>
            </button>
          </div>
        </div>

        {hasRooms && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <SummaryTile label={t('rooms.summary.total')} value={summary.total} icon={<BedDouble size={14} strokeWidth={1.5} />} />
            <SummaryTile label={t('rooms.summary.available')} value={summary.available} tone="ok" />
            <SummaryTile label={t('rooms.summary.occupied')} value={summary.occupied} tone="sage" />
            <SummaryTile label={t('rooms.summary.dirty')} value={summary.dirty} tone="attention" icon={<Sparkles size={14} strokeWidth={1.5} />} />
            <SummaryTile label={t('rooms.summary.maintenance')} value={summary.maintenance} tone="alert" icon={<Wrench size={14} strokeWidth={1.5} />} />
          </div>
        )}

        {showTypeForm && (
          <div className="card-luxury p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('rooms.newType')}</h3>
              <button onClick={() => setShowTypeForm(false)} className="p-1 hover:bg-bone-50 rounded-lg">
                <X size={16} strokeWidth={1.5} className="text-ink-400" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <LabeledInput label={t('rooms.typeCode')} value={typeForm.code} onChange={v => setTypeForm({ ...typeForm, code: v })} placeholder="STD, DLX, STE" />
              <LabeledInput label={t('rooms.typeName')} value={typeForm.name} onChange={v => setTypeForm({ ...typeForm, name: v })} />
              <LabeledInput className="md:col-span-2" label={t('rooms.typeDescription')} value={typeForm.description} onChange={v => setTypeForm({ ...typeForm, description: v })} />
              <LabeledInput type="number" label={t('rooms.maxOccupancy')} value={typeForm.maxOccupancy} onChange={v => setTypeForm({ ...typeForm, maxOccupancy: v })} />
              <LabeledInput type="number" label={t('rooms.defaultPrice')} value={typeForm.defaultPrice} onChange={v => setTypeForm({ ...typeForm, defaultPrice: v })} placeholder="0.00" />
              <LabeledInput type="number" label={t('rooms.maxAdults')} value={typeForm.maxAdults} onChange={v => setTypeForm({ ...typeForm, maxAdults: v })} />
              <LabeledInput type="number" label={t('rooms.maxChildren')} value={typeForm.maxChildren} onChange={v => setTypeForm({ ...typeForm, maxChildren: v })} />
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => setShowTypeForm(false)} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
                {t('rooms.cancel')}
              </button>
              <button
                onClick={handleCreateType}
                disabled={saving}
                className="px-4 py-2 bg-sage-500 hover:bg-sage-600 disabled:opacity-50 text-white rounded-xl text-sm font-medium"
              >
                {t('rooms.save')}
              </button>
            </div>
          </div>
        )}

        {showRoomForm && (
          <div className="card-luxury p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('rooms.newRoom')}</h3>
              <button onClick={() => setShowRoomForm(false)} className="p-1 hover:bg-bone-50 rounded-lg">
                <X size={16} strokeWidth={1.5} className="text-ink-400" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <LabeledInput label={t('rooms.number')} value={roomForm.number} onChange={v => setRoomForm({ ...roomForm, number: v })} placeholder="101, 202, Suite 1" />
              <LabeledInput label={t('rooms.floor')} value={roomForm.floor} onChange={v => setRoomForm({ ...roomForm, floor: v })} placeholder="1" />
              <div>
                <label className="block text-[11px] text-cc-text-muted mb-1">{t('rooms.roomType')}</label>
                <select
                  value={roomForm.roomTypeId}
                  onChange={e => setRoomForm({ ...roomForm, roomTypeId: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-bone-200 bg-white text-sm text-ink-700 focus:outline-none focus:border-sage-400"
                >
                  <option value="">—</option>
                  {roomTypes.map(rt => (
                    <option key={rt.id} value={rt.id}>{rt.code} · {rt.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => setShowRoomForm(false)} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
                {t('rooms.cancel')}
              </button>
              <button
                onClick={handleCreateRoom}
                disabled={saving}
                className="px-4 py-2 bg-sage-500 hover:bg-sage-600 disabled:opacity-50 text-white rounded-xl text-sm font-medium"
              >
                {t('rooms.save')}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-16 text-center text-[13px] text-cc-text-muted">…</div>
        ) : !hasTypes ? (
          <EmptyState
            icon={<Layers size={28} strokeWidth={1.5} />}
            title={t('rooms.empty.title')}
            description={t('rooms.empty.description')}
            action={
              <button
                onClick={() => setShowTypeForm(true)}
                className="cc-btn-primary"
              >
                <Plus size={16} strokeWidth={1.5} />
                {t('rooms.newType')}
              </button>
            }
          />
        ) : !hasRooms ? (
          <EmptyState
            icon={<BedDouble size={28} strokeWidth={1.5} />}
            title={t('rooms.empty.title')}
            description={t('rooms.empty.typesFirst')}
            action={
              <button
                onClick={() => setShowRoomForm(true)}
                className="cc-btn-primary"
              >
                <Plus size={16} strokeWidth={1.5} />
                {t('rooms.newRoom')}
              </button>
            }
          />
        ) : (
          <div className="space-y-6">
            {propertyId && hasRooms && (
              <RoomCalendar propertyId={propertyId} rooms={rooms} />
            )}

            <section>
              <div className="flex items-center gap-2 mb-3">
                <Layers size={14} strokeWidth={1.5} className="text-ink-400" />
                <h2 className="text-[11px] uppercase tracking-wider text-cc-text-muted">
                  {t('rooms.types')} · {roomTypes.length}
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {roomTypes.map(rt => (
                  <button
                    key={rt.id}
                    type="button"
                    onClick={() => openTypeDetail(rt.id)}
                    className="card-luxury p-4 text-left hover:border-bone-400 transition-colors"
                  >
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="text-[11px] font-mono text-cc-text-muted">{rt.code}</div>
                        <div className="font-display text-base text-ink-700">{rt.name}</div>
                      </div>
                      {rt.defaultPrice != null && (
                        <div className="text-right">
                          <div className="font-mono text-sm text-ink-700">R$ {rt.defaultPrice.toFixed(2)}</div>
                          <div className="text-[10px] text-cc-text-muted">{t('rooms.defaultPrice')}</div>
                        </div>
                      )}
                    </div>
                    {rt.description && (
                      <p className="text-[12px] text-cc-text-muted mt-2 leading-relaxed line-clamp-2">{rt.description}</p>
                    )}
                    <div className="flex items-center gap-3 mt-3 text-[11px] text-ink-400">
                      <span>{t('rooms.maxOccupancy')}: {rt.maxOccupancy}</span>
                      <span>·</span>
                      <span>{rt.maxAdults}A / {rt.maxChildren}C</span>
                      <span className="ml-auto text-ink-500">
                        {roomCountByType.get(rt.id) ?? 0} {t('rooms.rooms').toLowerCase()}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </section>

            <section>
              <div className="flex items-center gap-2 mb-3">
                <BedDouble size={14} strokeWidth={1.5} className="text-ink-400" />
                <h2 className="text-[11px] uppercase tracking-wider text-cc-text-muted">
                  {t('rooms.rooms')} · {rooms.length}
                </h2>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {rooms.map(r => {
                  const rt = typeById.get(r.roomTypeId)
                  const needsAttention = r.housekeepingStatus === 'dirty' || r.status === 'maintenance' || r.status === 'out_of_order'
                  const resInfo = reservationsByRoom.get(r.id)
                  const currentGuest = resInfo?.current?.res.primaryGuestId
                    ? guestById.get(resInfo.current.res.primaryGuestId)
                    : null
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => openRoomDetail(r.id)}
                      className="card-luxury p-3 text-left hover:border-bone-400 transition-colors"
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="font-display text-lg text-ink-700">{r.number}</div>
                        <span className={cn('w-2 h-2 rounded-full', statusDot[r.status])} aria-hidden />
                      </div>
                      <div className="text-[11px] text-cc-text-muted truncate">
                        {rt ? `${rt.code}` : '—'}
                        {r.floor ? ` · ${t('rooms.floor')} ${r.floor}` : ''}
                      </div>
                      <div className="mt-2 text-[11px] text-ink-500">
                        {t(`rooms.status.${r.status}` as Parameters<typeof t>[0])}
                      </div>
                      {currentGuest && (
                        <div className="mt-1.5 flex items-center gap-1 text-[10px] text-sage-600 truncate">
                          <User size={10} strokeWidth={1.5} />
                          <span className="truncate">{currentGuest.fullName.split(' ')[0]}</span>
                        </div>
                      )}
                      {needsAttention && (
                        <div className="mt-1.5 flex items-center gap-1 text-[10px] text-status-alert">
                          <AlertTriangle size={10} strokeWidth={1.5} />
                          {t(`rooms.hk.${r.housekeepingStatus}` as Parameters<typeof t>[0])}
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
            </section>
          </div>
        )}
      </div>

      {/* ─── Room detail modal ────────────────────────────────────── */}
      {detailRoomId && (() => {
        const r = rooms.find(x => x.id === detailRoomId)
        if (!r) return null
        const rt = typeById.get(r.roomTypeId)
        const resInfo = reservationsByRoom.get(r.id)
        const currentGuest = resInfo?.current?.res.primaryGuestId
          ? guestById.get(resInfo.current.res.primaryGuestId)
          : null
        const nextGuest = resInfo?.next?.res.primaryGuestId
          ? guestById.get(resInfo.next.res.primaryGuestId)
          : null
        return (
          <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
            <div className="glass-strong w-full md:max-w-lg rounded-t-[28px] md:rounded-[28px] p-6 max-h-[92vh] overflow-y-auto animate-slide-up">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <div className="text-[11px] font-mono text-cc-text-muted">{t('rooms.number')}</div>
                  <h2 className="font-display text-3xl text-ink-700">#{r.number}</h2>
                </div>
                <button onClick={closeRoomDetail} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                  <X size={18} strokeWidth={1.5} />
                </button>
              </div>

              {rt && (
                <p className="text-sm text-ink-500 mb-4">
                  {rt.name} <span className="font-mono text-xs text-ink-400">({rt.code})</span>
                  {r.floor && ` · ${t('rooms.floor')} ${r.floor}`}
                </p>
              )}

              {/* Status pickers — lado a lado */}
              <div className="grid grid-cols-2 gap-3 mb-5">
                <div>
                  <label className="kicker mb-1.5 block">Estado do quarto</label>
                  <select
                    value={r.status}
                    onChange={(e) => updateRoomStatus(r.id, e.target.value as RoomStatus)}
                    className="cc-input !py-2 !text-sm w-full"
                  >
                    <option value="available">{t('rooms.status.available')}</option>
                    <option value="occupied">{t('rooms.status.occupied')}</option>
                    <option value="reserved">{t('rooms.status.reserved')}</option>
                    <option value="cleaning">{t('rooms.status.cleaning')}</option>
                    <option value="maintenance">{t('rooms.status.maintenance')}</option>
                    <option value="out_of_order">{t('rooms.status.out_of_order')}</option>
                  </select>
                </div>
                <div>
                  <label className="kicker mb-1.5 block">Governança</label>
                  <select
                    value={r.housekeepingStatus}
                    onChange={(e) => updateRoomHousekeeping(r.id, e.target.value as HousekeepingStatus)}
                    className="cc-input !py-2 !text-sm w-full"
                  >
                    <option value="clean">{t('rooms.hk.clean')}</option>
                    <option value="dirty">{t('rooms.hk.dirty')}</option>
                    <option value="inspected">{t('rooms.hk.inspected')}</option>
                    <option value="out_of_service">{t('rooms.hk.out_of_service')}</option>
                  </select>
                </div>
              </div>

              {/* Hóspede atual */}
              <div className="mb-3">
                <div className="kicker mb-1.5">Hóspede atual</div>
                {resInfo?.current ? (
                  <Link
                    href={`/manager/reservations/${resInfo.current.res.id}`}
                    className="card-luxury p-3 flex items-center justify-between gap-3 hover:bg-bone-50/40 transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-ink-700 font-medium truncate">
                        {currentGuest?.fullName ?? '—'}
                      </div>
                      <div className="text-[11px] text-ink-500 mt-0.5">
                        <span className="font-mono">{resInfo.current.res.confirmationCode}</span>
                        {' · '}
                        {resInfo.current.item.checkInDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })}
                        {' → '}
                        {resInfo.current.item.checkOutDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })}
                      </div>
                    </div>
                    <ChevronRight size={14} strokeWidth={1.5} className="text-ink-400" />
                  </Link>
                ) : (
                  <div className="text-sm text-ink-400 italic">Ninguém no quarto</div>
                )}
              </div>

              {/* Próxima reserva */}
              <div className="mb-5">
                <div className="kicker mb-1.5">Próxima reserva</div>
                {resInfo?.next ? (
                  <Link
                    href={`/manager/reservations/${resInfo.next.res.id}`}
                    className="card-luxury p-3 flex items-center justify-between gap-3 hover:bg-bone-50/40 transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-ink-700 font-medium truncate">
                        {nextGuest?.fullName ?? '—'}
                      </div>
                      <div className="text-[11px] text-ink-500 mt-0.5">
                        <span className="font-mono">{resInfo.next.res.confirmationCode}</span>
                        {' · '}
                        <Calendar size={10} strokeWidth={1.5} className="inline mb-0.5" />
                        {' '}
                        {resInfo.next.item.checkInDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })}
                        {' → '}
                        {resInfo.next.item.checkOutDate.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })}
                      </div>
                    </div>
                    <ChevronRight size={14} strokeWidth={1.5} className="text-ink-400" />
                  </Link>
                ) : (
                  <div className="text-sm text-ink-400 italic">Sem próxima reserva nos próximos 60 dias</div>
                )}
              </div>

              {/* Round C1 — Bloqueios ativos do quarto */}
              {(() => {
                const myBlocks = activeBlocks.filter(b => b.room_id === r.id)
                if (myBlocks.length === 0) return null
                return (
                  <div className="mb-3">
                    <div className="kicker mb-1.5">Bloqueios ativos</div>
                    <div className="space-y-1.5">
                      {myBlocks.map(b => (
                        <div key={b.id} className="flex items-center gap-2 p-2 rounded-[10px] bg-status-alert-soft border border-status-alert-border text-xs">
                          <Lock size={11} strokeWidth={1.5} className="text-status-alert-text flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="text-status-alert-text font-medium">{b.kind}</div>
                            <div className="text-ink-600">{b.reason}</div>
                            <div className="text-[10px] text-ink-500 font-mono">
                              {new Date(b.start_date).toLocaleDateString(getBcpLocaleNow())} → {new Date(b.end_date).toLocaleDateString(getBcpLocaleNow())}
                            </div>
                          </div>
                          <button
                            onClick={() => releaseBlock(b.id)}
                            disabled={busyOp}
                            className="text-[11px] text-sage-700 hover:underline inline-flex items-center gap-1"
                          >
                            <Unlock size={11} strokeWidth={1.5} />
                            Liberar
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })()}

              {/* Round C1 + C3 — ações operacionais */}
              <div className="flex gap-2 flex-wrap mb-3">
                <button
                  onClick={() => setShowBlockModal(r.id)}
                  className="cc-btn-ghost text-xs inline-flex items-center gap-1"
                >
                  <Lock size={12} strokeWidth={1.5} />
                  Bloquear UH
                </button>
                {r.status === 'occupied' && (
                  <button
                    onClick={() => setShowMoveAll(r.id)}
                    className="cc-btn-ghost text-xs inline-flex items-center gap-1"
                  >
                    <Move size={12} strokeWidth={1.5} />
                    Mover todos hóspedes
                  </button>
                )}
              </div>

              <div className="flex gap-2">
                <button onClick={closeRoomDetail} className="cc-btn-secondary flex-1">
                  Fechar
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Round C1 — Modal bloqueio UH */}
      {showBlockModal && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55 animate-fade-in"
          onClick={() => setShowBlockModal(null)}
        >
          <div
            className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">Bloquear UH</h2>
              <button onClick={() => setShowBlockModal(null)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-xs text-ink-500 mb-4">
              Quarto fica indisponível pra venda no período. Verifica overlap com reservas ativas — se tiver, cancele/mova primeiro.
            </p>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-ink-600 mb-1 block">De *</label>
                  <input
                    type="date"
                    value={blockForm.start_date}
                    onChange={(e) => setBlockForm(p => ({ ...p, start_date: e.target.value }))}
                    className="input"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-ink-600 mb-1 block">Até *</label>
                  <input
                    type="date"
                    value={blockForm.end_date}
                    onChange={(e) => setBlockForm(p => ({ ...p, end_date: e.target.value }))}
                    className="input"
                  />
                </div>
              </div>
              <div>
                <label className="text-[11px] text-ink-600 mb-1 block">Tipo</label>
                <select
                  value={blockForm.kind}
                  onChange={(e) => setBlockForm(p => ({ ...p, kind: e.target.value }))}
                  className="input"
                >
                  <option value="maintenance">Manutenção</option>
                  <option value="event">Evento (festa colaboradores etc.)</option>
                  <option value="technical">Técnica (manga emergência)</option>
                  <option value="owner_use">Uso do proprietário/cortesia</option>
                  <option value="long_renovation">Reforma prolongada</option>
                  <option value="other">Outro</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-ink-600 mb-1 block">Motivo *</label>
                <input
                  value={blockForm.reason}
                  onChange={(e) => setBlockForm(p => ({ ...p, reason: e.target.value }))}
                  placeholder="Ex: pintura completa, troca de AC, reforma..."
                  className="input"
                  autoFocus
                />
              </div>
              <div>
                <label className="text-[11px] text-ink-600 mb-1 block">Notas (opcional)</label>
                <textarea
                  value={blockForm.notes}
                  onChange={(e) => setBlockForm(p => ({ ...p, notes: e.target.value }))}
                  rows={2}
                  className="input resize-none"
                />
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowBlockModal(null)} className="cc-btn-secondary flex-1" disabled={busyOp}>
                Cancelar
              </button>
              <button
                onClick={submitBlock}
                disabled={busyOp || !blockForm.reason.trim()}
                className="cc-btn-primary flex-1 inline-flex items-center justify-center gap-1.5"
              >
                <Lock size={13} strokeWidth={1.5} />
                {busyOp ? 'Bloqueando…' : 'Bloquear'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Round C3 — Modal mover todos hóspedes */}
      {showMoveAll && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center md:p-4 bg-ink-900/55 animate-fade-in"
          onClick={() => setShowMoveAll(null)}
        >
          <div
            className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[22px] leading-tight text-ink-700">Mover todos hóspedes</h2>
              <button onClick={() => setShowMoveAll(null)} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-xs text-ink-500 mb-4">
              Move TODAS as reservas ativas deste quarto pra outro de uma vez. Útil em eventos
              (coordenadora pede pra mudar grupo inteiro de bloco) ou problema mecânico no quarto.
            </p>
            <label className="text-[11px] text-ink-600 mb-1 block">Quarto destino *</label>
            <select
              value={moveAllTarget}
              onChange={(e) => setMoveAllTarget(e.target.value)}
              className="input"
              autoFocus
            >
              <option value="">— escolha —</option>
              {rooms.filter(r => r.id !== showMoveAll && r.status === 'available').map(r => {
                const rt = typeById.get(r.roomTypeId)
                return (
                  <option key={r.id} value={r.id}>
                    #{r.number}{rt ? ` · ${rt.name}` : ''}
                  </option>
                )
              })}
            </select>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowMoveAll(null)} className="cc-btn-secondary flex-1" disabled={busyOp}>
                Cancelar
              </button>
              <button
                onClick={submitMoveAll}
                disabled={busyOp || !moveAllTarget}
                className="cc-btn-primary flex-1 inline-flex items-center justify-center gap-1.5"
              >
                <Move size={13} strokeWidth={1.5} />
                {busyOp ? 'Movendo…' : 'Mover todos'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Type detail modal ────────────────────────────────────── */}
      {detailTypeId && typeEditForm && (() => {
        const rt = roomTypes.find(x => x.id === detailTypeId)
        if (!rt) return null
        return (
          <div className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center md:p-4 animate-fade-in">
            <div className="glass-strong w-full md:max-w-lg rounded-t-[28px] md:rounded-[28px] p-6 max-h-[92vh] overflow-y-auto animate-slide-up">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <div className="text-[11px] font-mono text-cc-text-muted">{typeEditForm.code}</div>
                  <h2 className="font-display text-2xl text-ink-700">{typeEditForm.name || rt.name}</h2>
                  <p className="text-[11px] text-ink-500 mt-1">
                    {roomCountByType.get(rt.id) ?? 0} {t('rooms.rooms').toLowerCase()}
                  </p>
                </div>
                <button onClick={closeTypeDetail} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                  <X size={18} strokeWidth={1.5} />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <LabeledInput label={t('rooms.typeCode')} value={typeEditForm.code}
                  onChange={v => setTypeEditForm(p => p ? { ...p, code: v } : p)} />
                <LabeledInput label={t('rooms.typeName')} value={typeEditForm.name}
                  onChange={v => setTypeEditForm(p => p ? { ...p, name: v } : p)} />
                <LabeledInput className="col-span-2" label={t('rooms.typeDescription')} value={typeEditForm.description}
                  onChange={v => setTypeEditForm(p => p ? { ...p, description: v } : p)} />
                <LabeledInput type="number" label={t('rooms.maxOccupancy')} value={typeEditForm.maxOccupancy}
                  onChange={v => setTypeEditForm(p => p ? { ...p, maxOccupancy: v } : p)} />
                <LabeledInput type="number" label={t('rooms.defaultPrice')} value={typeEditForm.defaultPrice}
                  onChange={v => setTypeEditForm(p => p ? { ...p, defaultPrice: v } : p)} placeholder="0.00" />
                <LabeledInput type="number" label={t('rooms.maxAdults')} value={typeEditForm.maxAdults}
                  onChange={v => setTypeEditForm(p => p ? { ...p, maxAdults: v } : p)} />
                <LabeledInput type="number" label={t('rooms.maxChildren')} value={typeEditForm.maxChildren}
                  onChange={v => setTypeEditForm(p => p ? { ...p, maxChildren: v } : p)} />
              </div>

              <div className="flex gap-2 mt-5">
                <button onClick={closeTypeDetail} className="cc-btn-secondary flex-1" disabled={saving}>
                  {t('rooms.cancel')}
                </button>
                <button onClick={saveTypeEdit} className="cc-btn-primary flex-1 inline-flex items-center justify-center gap-1.5" disabled={saving}>
                  <Save size={14} strokeWidth={1.5} />
                  {saving ? t('common.saving') : t('rooms.save')}
                </button>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}

function SummaryTile({
  label,
  value,
  tone,
  icon,
}: {
  label: string
  value: number
  tone?: 'ok' | 'sage' | 'attention' | 'alert'
  icon?: React.ReactNode
}) {
  const toneClass =
    tone === 'ok' ? 'text-status-ok' :
    tone === 'sage' ? 'text-sage-600' :
    tone === 'attention' ? 'text-status-attention' :
    tone === 'alert' ? 'text-status-alert' :
    'text-ink-700'
  return (
    <div className="card-luxury px-4 py-3">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-cc-text-muted">
        {icon}
        <span>{label}</span>
      </div>
      <div className={cn('font-display text-2xl leading-none mt-1', toneClass)}>{value}</div>
    </div>
  )
}

function LabeledInput({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  className,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  type?: string
  className?: string
}) {
  return (
    <div className={className}>
      <label className="block text-[11px] text-cc-text-muted mb-1">{label}</label>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full px-3 py-2 rounded-xl border border-bone-200 bg-white text-sm text-ink-700 focus:outline-none focus:border-sage-400"
      />
    </div>
  )
}
