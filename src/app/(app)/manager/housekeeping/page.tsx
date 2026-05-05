'use client'

/**
 * DOMUS Housekeeping Board
 * ─────────────────────────
 * Kanban de governança: 4 colunas (Sujo / Limpo / Vistoriado / Fora de
 * serviço) com drag-and-drop nativo HTML5 — quem arrasta um card pra
 * outra coluna, dispara o UPDATE no rooms.housekeeping_status e emite
 * o evento `room.housekeeping_updated`.
 *
 * Visual:
 *  · Card mostra número do quarto, tipo, status operacional (occupied,
 *    cleaning, etc.) e dot de hóspede atual se houver.
 *  · Filtros por tipo e andar no header.
 *  · Stats no topo: quantos em cada estado + alerta de "dirty" excessivo.
 *
 * Por que HTML5 nativo: pra evitar dependência (@dnd-kit, react-dnd) num
 * caso de uso desktop-first onde o drag nativo é estável.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Sparkles, AlertTriangle, BedDouble, User, Wrench, CheckCircle2, ClipboardList, Plus, Check } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import {
  roomMapper, roomTypeMapper, reservationMapper,
  reservationItemMapper, hotelGuestMapper,
} from '@/lib/db-mappers'
import { emitClientEvent } from '@/lib/client-events'
import type {
  Room, RoomType, HousekeepingStatus,
  Reservation, ReservationItem, HotelGuest,
} from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type HkTask = {
  id: string
  property_id: string
  room_id: string
  kind: 'turn_down' | 'departure' | 'stayover' | 'inspection' | 'deep_clean' | 'maintenance'
  assigned_to: string | null
  status: 'pending' | 'in_progress' | 'done' | 'skipped'
  priority: 'low' | 'normal' | 'high' | 'urgent'
  scheduled_for: string
  estimated_minutes: number
  actual_minutes: number | null
  notes: string | null
}

type StaffProfile = { id: string; name: string | null; role: string | null }

const TASK_KIND_LABELS: Record<HkTask['kind'], string> = {
  turn_down: 'Arrumação noturna',
  departure: 'Limpeza pós-checkout',
  stayover: 'Limpeza diária',
  inspection: 'Vistoria',
  deep_clean: 'Limpeza profunda',
  maintenance: 'Manutenção',
}

const COLUMNS: { id: HousekeepingStatus; tone: 'attention' | 'ready' | 'progress' | 'alert' }[] = [
  { id: 'dirty',          tone: 'attention' },
  { id: 'clean',          tone: 'ready' },
  { id: 'inspected',      tone: 'progress' },
  { id: 'out_of_service', tone: 'alert' },
]

function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function HousekeepingPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [rooms, setRooms] = useState<Room[]>([])
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  const [activeReservations, setActiveReservations] = useState<Reservation[]>([])
  const [activeItems, setActiveItems] = useState<ReservationItem[]>([])
  const [guestById, setGuestById] = useState<Map<string, HotelGuest>>(new Map())
  const [filterType, setFilterType] = useState<string>('')   // '' = todos
  const [filterFloor, setFilterFloor] = useState<string>('')
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverCol, setDragOverCol] = useState<HousekeepingStatus | null>(null)
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [tasks, setTasks] = useState<HkTask[]>([])
  const [staff, setStaff] = useState<StaffProfile[]>([])
  const [generatingTasks, setGeneratingTasks] = useState(false)
  const [taskBusy, setTaskBusy] = useState<string | null>(null)
  // Round C2 — discrepância
  const [discrepancy, setDiscrepancy] = useState<Array<{
    reservation_id: string; confirmation_code: string;
    guest_name: string | null;
    room_id: string; room_number: string;
    check_out_date: string; check_out_time: string | null;
    housekeeping_status: string; verified: boolean;
  }>>([])

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoading(true)

    const today = toYmd(new Date())
    const [roomsRes, typesRes, resRes, itemsRes, guestsRes, tasksRes, staffRes] = await Promise.all([
      supabase.from('rooms').select('*').eq('property_id', propertyId).eq('active', true).order('number'),
      supabase.from('room_types').select('*').eq('property_id', propertyId).order('display_order'),
      supabase.from('reservations').select('*')
        .eq('property_id', propertyId)
        .eq('status', 'checked_in'),
      supabase.from('reservation_items').select('*')
        .eq('property_id', propertyId)
        .lte('check_in_date', today)
        .gt('check_out_date', today),
      supabase.from('hotel_guests').select('*').eq('property_id', propertyId),
      supabase.from('housekeeping_tasks').select('*')
        .eq('property_id', propertyId)
        .eq('scheduled_for', today)
        .order('priority', { ascending: false }),
      supabase.from('profiles').select('id, name, role')
        .eq('property_id', propertyId).eq('active', true)
        .order('name'),
    ])
    setRooms((roomsRes.data ?? []).map(roomMapper.fromDb))
    setRoomTypes((typesRes.data ?? []).map(roomTypeMapper.fromDb))
    setActiveReservations((resRes.data ?? []).map(reservationMapper.fromDb))
    setActiveItems((itemsRes.data ?? []).map(reservationItemMapper.fromDb))

    // Round C2 — discrepância (lista quartos checkout do dia)
    const { data: discData } = await supabase.rpc('housekeeping_discrepancy', {
      p_property_id: propertyId,
      p_audit_date: today,
    })
    if (discData) {
      const result = discData as { ok: boolean; rooms?: Array<{
        reservation_id: string; confirmation_code: string;
        guest_name: string | null;
        room_id: string; room_number: string; check_out_date: string;
        check_out_time: string | null; housekeeping_status: string;
        verified: boolean
      }> }
      if (result.ok) setDiscrepancy(result.rooms ?? [])
    }
    const gMap = new Map<string, HotelGuest>()
    ;(guestsRes.data ?? []).forEach(g => {
      const guest = hotelGuestMapper.fromDb(g)
      gMap.set(guest.id, guest)
    })
    setGuestById(gMap)
    setTasks((tasksRes.data ?? []) as HkTask[])
    setStaff((staffRes.data ?? []) as StaffProfile[])
    setLoading(false)
  }, [propertyId])

  const generateTasks = async () => {
    if (!propertyId) return
    setGeneratingTasks(true)
    const { data, error } = await supabase.rpc('generate_daily_housekeeping_tasks', {
      p_property_id: propertyId,
    })
    setGeneratingTasks(false)
    if (error) { toast.error(error.message); return }
    const result = data as { ok: boolean; created: number; skipped: number }
    toast.success(`${result.created} tarefas criadas${result.skipped > 0 ? ` (${result.skipped} já existiam)` : ''}`)
    load()
  }

  const assignTask = async (taskId: string, profileId: string) => {
    setTaskBusy(taskId)
    const { error } = await supabase.rpc('assign_housekeeping_task', {
      p_task_id: taskId,
      p_staff_id: profileId || null,
    })
    setTaskBusy(null)
    if (error) { toast.error(error.message); return }
    toast.success('Atribuída')
    load()
  }

  const startTask = async (taskId: string) => {
    setTaskBusy(taskId)
    const { error } = await supabase.rpc('start_housekeeping_task', { p_task_id: taskId })
    setTaskBusy(null)
    if (error) { toast.error(error.message); return }
    toast.success('Iniciada')
    load()
  }

  const completeTask = async (taskId: string) => {
    setTaskBusy(taskId)
    const { error } = await supabase.rpc('complete_housekeeping_task', {
      p_task_id: taskId,
      p_photos_after: null,
      p_notes: null,
    })
    setTaskBusy(null)
    if (error) { toast.error(error.message); return }
    toast.success('Concluída')
    load()
  }

  const staffById = useMemo(() => {
    const m = new Map<string, StaffProfile>()
    staff.forEach(s => m.set(s.id, s))
    return m
  }, [staff])

  const roomById = useMemo(() => {
    const m = new Map<string, Room>()
    rooms.forEach(r => m.set(r.id, r))
    return m
  }, [rooms])

  usePageBootstrap(load, setLoading)

  // Reservation atual por roomId pra mostrar nome do hóspede no card
  const currentByRoom = useMemo(() => {
    const m = new Map<string, { res: Reservation; item: ReservationItem }>()
    const resById = new Map(activeReservations.map(r => [r.id, r]))
    for (const item of activeItems) {
      if (!item.roomId) continue
      const res = resById.get(item.reservationId)
      if (!res) continue
      m.set(item.roomId, { res, item })
    }
    return m
  }, [activeReservations, activeItems])

  const typeById = useMemo(() => {
    const m = new Map<string, RoomType>()
    roomTypes.forEach(rt => m.set(rt.id, rt))
    return m
  }, [roomTypes])

  // Filtros aplicados antes de bucketizar nas colunas
  const filtered = useMemo(() => {
    return rooms.filter(r => {
      if (filterType && r.roomTypeId !== filterType) return false
      if (filterFloor && String(r.floor ?? '') !== filterFloor) return false
      return true
    })
  }, [rooms, filterType, filterFloor])

  // Quartos agrupados por housekeeping_status
  const byColumn = useMemo(() => {
    const map: Record<HousekeepingStatus, Room[]> = {
      dirty: [], clean: [], inspected: [], out_of_service: [],
    }
    filtered.forEach(r => {
      // Defensive: se aparecer um status fora dos 4 conhecidos, joga em 'dirty'
      const col = (map[r.housekeepingStatus] ?? map.dirty)
      col.push(r)
    })
    return map
  }, [filtered])

  // Floors únicos pra filtro
  const floors = useMemo(() => {
    const s = new Set<string>()
    rooms.forEach(r => { if (r.floor != null) s.add(String(r.floor)) })
    return Array.from(s).sort()
  }, [rooms])

  // ─── Drag handlers ──────────────────────────────────────────────
  const onDragStart = (e: React.DragEvent, roomId: string) => {
    setDraggingId(roomId)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', roomId)
  }
  const onDragEnd = () => {
    setDraggingId(null)
    setDragOverCol(null)
  }
  const onColDragOver = (e: React.DragEvent, col: HousekeepingStatus) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragOverCol(col)
  }
  const onColDragLeave = (col: HousekeepingStatus) => {
    if (dragOverCol === col) setDragOverCol(null)
  }
  const onColDrop = async (e: React.DragEvent, col: HousekeepingStatus) => {
    e.preventDefault()
    setDragOverCol(null)
    const roomId = e.dataTransfer.getData('text/plain') || draggingId
    if (!roomId || !propertyId) { setDraggingId(null); return }

    const room = rooms.find(r => r.id === roomId)
    if (!room || room.housekeepingStatus === col) { setDraggingId(null); return }

    setUpdatingId(roomId)
    const { error } = await supabase.from('rooms')
      .update({ housekeeping_status: col, updated_at: new Date().toISOString() })
      .eq('id', roomId)
    setUpdatingId(null)
    setDraggingId(null)

    if (error) { toast.error(error.message); return }

    emitClientEvent({
      type: 'room.housekeeping_updated',
      entityType: 'room', entityId: roomId, propertyId,
      payload: { housekeepingStatus: col, actorId: currentUser?.id },
    })
    toast.success(`#${room.number} → ${t(`rooms.hk.${col}` as Parameters<typeof t>[0])}`)
    load()
  }

  return (
    <div className="page-enter">
      <Header title={t('housekeeping.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 py-6">
        <div className="flex items-start justify-between gap-4 mb-6 flex-wrap">
          <div>
            <h1 className="font-display text-3xl text-ink-700">{t('housekeeping.title')}</h1>
            <p className="text-sm text-ink-500 mt-1">{t('housekeeping.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="cc-input !py-1.5 !text-sm"
            >
              <option value="">{t('housekeeping.allTypes')}</option>
              {roomTypes.map(rt => (
                <option key={rt.id} value={rt.id}>{rt.code}</option>
              ))}
            </select>
            {floors.length > 0 && (
              <select
                value={filterFloor}
                onChange={(e) => setFilterFloor(e.target.value)}
                className="cc-input !py-1.5 !text-sm"
              >
                <option value="">{t('housekeeping.allFloors')}</option>
                {floors.map(f => (
                  <option key={f} value={f}>{t('rooms.floor')} {f}</option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Stat tiles */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          {COLUMNS.map(c => (
            <StatTile
              key={c.id}
              label={t(`rooms.hk.${c.id}` as Parameters<typeof t>[0])}
              count={byColumn[c.id].length}
              icon={iconFor(c.id)}
              tone={c.tone}
            />
          ))}
        </div>

        {/* Kanban */}
        {loading ? (
          <div className="card-luxury p-10 text-center text-sm text-ink-500">{t('common.loading')}</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {COLUMNS.map(col => (
              <Column
                key={col.id}
                col={col.id}
                tone={col.tone}
                rooms={byColumn[col.id]}
                isOver={dragOverCol === col.id}
                draggingId={draggingId}
                updatingId={updatingId}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                onDragOver={onColDragOver}
                onDragLeave={onColDragLeave}
                onDrop={onColDrop}
                t={t}
                typeById={typeById}
                currentByRoom={currentByRoom}
                guestById={guestById}
              />
            ))}
          </div>
        )}

        <p className="text-[11px] text-ink-400 mt-6">
          {t('housekeeping.dragHint')}
        </p>

        {/* ─── Tasks de hoje ──────────────────────────────────────── */}
        <section className="mt-10">
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <ClipboardList size={16} strokeWidth={1.5} className="text-ink-400" />
              <h2 className="font-display text-lg text-ink-700">Tarefas de hoje</h2>
              <span className="text-[11px] font-mono text-ink-400">
                {tasks.filter(tk => tk.status !== 'done').length} pendentes · {tasks.filter(tk => tk.status === 'done').length} concluídas
              </span>
            </div>
            <button
              onClick={generateTasks}
              disabled={generatingTasks}
              className="cc-btn-ghost inline-flex items-center gap-1.5 text-xs"
            >
              <Plus size={12} strokeWidth={1.5} />
              {generatingTasks ? 'Gerando…' : 'Gerar tarefas do dia'}
            </button>
          </div>

          {tasks.length === 0 ? (
            <div className="card-luxury p-6 text-center text-sm text-ink-400">
              Nenhuma tarefa programada hoje. Clique em "Gerar tarefas do dia" para criar baseado em check-ins/outs.
            </div>
          ) : (
            <div className="card-luxury divide-y divide-cc-border">
              {tasks.map(tk => {
                const room = roomById.get(tk.room_id)
                const assignee = tk.assigned_to ? staffById.get(tk.assigned_to) : null
                const isDone = tk.status === 'done'
                const isBusy = taskBusy === tk.id
                return (
                  <div key={tk.id} className={cn(
                    'p-3 flex items-center gap-3 text-sm flex-wrap md:flex-nowrap',
                    isDone && 'opacity-60',
                  )}>
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <span className={cn(
                        'inline-block w-1.5 h-1.5 rounded-full flex-shrink-0',
                        tk.priority === 'urgent' ? 'bg-status-alert' :
                        tk.priority === 'high'   ? 'bg-clay-400' :
                        tk.priority === 'normal' ? 'bg-sage-400' :
                                                   'bg-ink-300',
                      )} />
                      <div className="font-display text-sm text-ink-700 flex-shrink-0">#{room?.number ?? '—'}</div>
                      <div className="text-ink-700 truncate">{TASK_KIND_LABELS[tk.kind]}</div>
                      <span className="text-[10px] font-mono text-ink-400 flex-shrink-0">
                        ~{tk.estimated_minutes}min
                      </span>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {!isDone && (
                        <select
                          value={tk.assigned_to ?? ''}
                          onChange={(e) => assignTask(tk.id, e.target.value)}
                          disabled={isBusy}
                          className="cc-input !py-1 !text-xs"
                        >
                          <option value="">— sem camareira —</option>
                          {staff.map(s => (
                            <option key={s.id} value={s.id}>{s.name ?? s.id}</option>
                          ))}
                        </select>
                      )}
                      {isDone && assignee && (
                        <span className="text-[11px] text-sage-600 inline-flex items-center gap-1">
                          <CheckCircle2 size={11} strokeWidth={1.5} />
                          {assignee.name ?? '—'}
                          {tk.actual_minutes && <span className="text-ink-400">({tk.actual_minutes}min)</span>}
                        </span>
                      )}
                      {!isDone && tk.status === 'pending' && (
                        <button
                          onClick={() => startTask(tk.id)}
                          disabled={isBusy}
                          className="cc-btn-ghost inline-flex items-center gap-1 text-xs"
                        >
                          ▶ Iniciar
                        </button>
                      )}
                      {!isDone && (
                        <button
                          onClick={() => completeTask(tk.id)}
                          disabled={isBusy}
                          className="cc-btn-ghost inline-flex items-center gap-1 text-xs"
                        >
                          <Check size={12} strokeWidth={1.5} />
                          Concluir
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* Round C2 — Discrepância de checkout (anti-fraude). Lista
            quartos com checkout do dia pra governança verificar
            fisicamente saída. Felipe (Totvs): "será que não deram um
            migué, fizeram o checkout, esqueceram algo, voltaram e
            ficaram de graça?" */}
        {discrepancy.length > 0 && (
          <section className="mt-8">
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle size={14} strokeWidth={1.5} className="text-status-attention-text" />
              <h2 className="font-display text-lg text-ink-700">Discrepância · checkouts do dia</h2>
              <span className="text-[11px] font-mono text-ink-400">
                {discrepancy.filter(d => !d.verified).length} pendente(s)
              </span>
            </div>
            <p className="text-xs text-ink-500 mb-3">
              Quartos com checkout hoje. Governança passa em cada um pra confirmar saída física do hóspede e verificar se nada ficou pra trás.
            </p>
            <div className="card-luxury divide-y divide-cc-border">
              {discrepancy.map(d => (
                <div key={d.reservation_id} className="p-3 flex items-center gap-3 text-sm flex-wrap">
                  <span className="text-sm font-mono text-ink-700 font-medium w-12 flex-shrink-0">
                    #{d.room_number}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-ink-700">{d.guest_name ?? '—'}</div>
                    <div className="text-[11px] text-ink-500 font-mono">
                      {d.confirmation_code}
                      {d.check_out_time && ` · saiu ${new Date(d.check_out_time).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}`}
                    </div>
                  </div>
                  <span className={cn(
                    'text-[10px] px-2 py-0.5 rounded-full border font-medium flex-shrink-0',
                    d.housekeeping_status === 'dirty' ? 'bg-clay-50 text-clay-700 border-clay-200' :
                    d.housekeeping_status === 'clean' ? 'bg-sage-100 text-sage-800 border-sage-300' :
                    d.housekeeping_status === 'inspected' ? 'bg-sage-100 text-sage-800 border-sage-300' :
                    'bg-bone-100 text-ink-600 border-bone-300',
                  )}>
                    {d.housekeeping_status === 'dirty' ? 'Sujo · pendente' :
                     d.housekeeping_status === 'clean' ? 'Limpo · verificado' :
                     d.housekeeping_status === 'inspected' ? 'Inspeção' :
                     d.housekeeping_status}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

function iconFor(s: HousekeepingStatus) {
  if (s === 'clean') return <Sparkles size={14} strokeWidth={1.5} />
  if (s === 'inspected') return <CheckCircle2 size={14} strokeWidth={1.5} />
  if (s === 'out_of_service') return <Wrench size={14} strokeWidth={1.5} />
  return <AlertTriangle size={14} strokeWidth={1.5} />
}

function StatTile({
  label, count, icon, tone,
}: {
  label: string
  count: number
  icon: React.ReactNode
  tone: 'attention' | 'ready' | 'progress' | 'alert'
}) {
  const toneClass =
    tone === 'ready'     ? 'text-status-ready-text dark:text-sage-200' :
    tone === 'attention' ? 'text-status-attention-text dark:text-clay-300' :
    tone === 'progress'  ? 'text-status-progress-text dark:text-sage-200' :
                            'text-status-alert-text dark:text-clay-300'
  return (
    <div className="card-luxury p-3">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-cc-text-muted">
        <span className={toneClass}>{icon}</span>
        <span>{label}</span>
      </div>
      <div className={cn('font-display text-2xl leading-none mt-1', toneClass)}>{count}</div>
    </div>
  )
}

function Column({
  col, tone, rooms, isOver, draggingId, updatingId,
  onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop,
  t, typeById, currentByRoom, guestById,
}: {
  col: HousekeepingStatus
  tone: 'attention' | 'ready' | 'progress' | 'alert'
  rooms: Room[]
  isOver: boolean
  draggingId: string | null
  updatingId: string | null
  onDragStart: (e: React.DragEvent, roomId: string) => void
  onDragEnd: () => void
  onDragOver: (e: React.DragEvent, col: HousekeepingStatus) => void
  onDragLeave: (col: HousekeepingStatus) => void
  onDrop: (e: React.DragEvent, col: HousekeepingStatus) => void
  t: (k: string) => string
  typeById: Map<string, RoomType>
  currentByRoom: Map<string, { res: Reservation; item: ReservationItem }>
  guestById: Map<string, HotelGuest>
}) {
  const headerToneClass =
    tone === 'ready'     ? 'text-status-ready-text dark:text-sage-200 border-l-status-ready' :
    tone === 'attention' ? 'text-status-attention-text dark:text-clay-300 border-l-status-attention' :
    tone === 'progress'  ? 'text-status-progress-text dark:text-sage-200 border-l-status-progress' :
                            'text-status-alert-text dark:text-clay-300 border-l-status-alert'
  return (
    <div
      onDragOver={(e) => onDragOver(e, col)}
      onDragLeave={() => onDragLeave(col)}
      onDrop={(e) => onDrop(e, col)}
      className={cn(
        'rounded-domus-card border transition-colors min-h-[400px]',
        isOver
          ? 'border-sage-400 bg-sage-50 dark:bg-sage-500/15'
          : 'border-cc-border bg-bone-50 dark:bg-ink-600',
      )}
    >
      <div className={cn(
        'px-3 py-2.5 border-b border-cc-border flex items-center justify-between border-l-2',
        headerToneClass,
      )}>
        <div className="flex items-center gap-1.5">
          {iconFor(col)}
          <span className="text-xs font-medium uppercase tracking-wider">
            {t(`rooms.hk.${col}` as Parameters<typeof t>[0])}
          </span>
        </div>
        <span className="text-[11px] font-mono text-ink-400 dark:text-bone-300">
          {rooms.length}
        </span>
      </div>
      <div className="p-2 space-y-1.5">
        {rooms.length === 0 ? (
          <p className="text-[11px] text-ink-400 dark:text-bone-400 text-center py-6 italic">
            {t('housekeeping.empty')}
          </p>
        ) : (
          rooms.map(room => {
            const rt = typeById.get(room.roomTypeId)
            const cur = currentByRoom.get(room.id)
            const guest = cur?.res.primaryGuestId ? guestById.get(cur.res.primaryGuestId) : null
            const isDragging = draggingId === room.id
            const isUpdating = updatingId === room.id
            return (
              <div
                key={room.id}
                draggable={!isUpdating}
                onDragStart={(e) => onDragStart(e, room.id)}
                onDragEnd={onDragEnd}
                className={cn(
                  'card-luxury p-2.5 cursor-grab select-none transition',
                  isDragging && 'opacity-40 scale-[0.98]',
                  isUpdating && 'opacity-60 cursor-wait',
                )}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-display text-base text-ink-700 dark:text-bone-50">
                    #{room.number}
                  </span>
                  <span className="text-[10px] font-mono text-ink-400 dark:text-bone-300">
                    {rt?.code ?? '—'}
                  </span>
                </div>
                <div className="text-[10px] text-ink-500 dark:text-bone-300 flex items-center gap-2">
                  <span className="inline-flex items-center gap-1">
                    <BedDouble size={10} strokeWidth={1.5} />
                    {t(`rooms.status.${room.status}` as Parameters<typeof t>[0])}
                  </span>
                  {room.floor && <span>· {t('rooms.floor')} {room.floor}</span>}
                </div>
                {guest && (
                  <div className="text-[10px] text-sage-600 dark:text-sage-200 inline-flex items-center gap-1 mt-1 truncate">
                    <User size={10} strokeWidth={1.5} />
                    <span className="truncate">{guest.fullName.split(' ')[0]}</span>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
