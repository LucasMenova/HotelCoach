'use client'

/**
 * Mobius Hotel · Quadro de governança
 * ─────────────────────────
 * Kanban de governança: 4 colunas (Sujo / Limpo / Vistoriado / Fora de
 * serviço) com drag-and-drop nativo HTML5 — quem arrasta um card pra
 * outra coluna, dispara o UPDATE no rooms.housekeeping_status e emite
 * o evento `room.housekeeping_updated`.
 *
 * Visual (Design System v3 · Liquid Glass):
 *  · Colunas em vidro; card do quarto em tinta com régua de cor por
 *    estado (ember = sujo, verdigris = limpo/vistoriado, brick = bloqueado).
 *  · Mudança de estado anima o card entre colunas (Framer layoutId).
 *    O wrapper do card é um motion.div separado do elemento `draggable`
 *    porque os handlers de drag do Framer conflitam com os nativos.
 *  · Filtros por tipo e andar no header; KPIs com CountUp e barra de
 *    distribuição.
 *
 * Por que HTML5 nativo: pra evitar dependência (@dnd-kit, react-dnd) num
 * caso de uso desktop-first onde o drag nativo é estável.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import {
  Sparkles, AlertTriangle, BedDouble, User, Wrench, CheckCircle2, ClipboardList,
  Plus, Check, Play, Loader2, ShieldCheck,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { EmptyState } from '@/components/shared/EmptyState'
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
type TaskSummary = { pending: number; in_progress: number; completed: number; urgent: number }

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

// Cor por estado — só paleta Mobius. `bar` = régua/ponto, `text` = ícone
// e número, `chip` = pílula de status. Dark mode vem dos overrides globais.
const HK_TONE: Record<HousekeepingStatus, { bar: string; text: string; chip: string }> = {
  dirty:          { bar: 'bg-clay-400',  text: 'text-clay-600',          chip: 'bg-clay-50 text-clay-600 border-clay-200' },
  clean:          { bar: 'bg-sage-400',  text: 'text-sage-600',          chip: 'bg-sage-50 text-sage-600 border-sage-200' },
  inspected:      { bar: 'bg-sage-600',  text: 'text-sage-700',          chip: 'bg-status-ready-soft text-status-ready-text border-status-ready-border' },
  out_of_service: { bar: 'bg-alert-soft', text: 'text-status-alert-text', chip: 'bg-status-alert-soft text-status-alert-text border-status-alert-border' },
}

const PRIORITY_DOT: Record<HkTask['priority'], string> = {
  urgent: 'bg-alert-soft',
  high:   'bg-clay-400',
  normal: 'bg-sage-400',
  low:    'bg-ink-200',
}

const EASE = [0.2, 0.8, 0.2, 1] as const

function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function HousekeepingPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion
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
  const [taskSummary, setTaskSummary] = useState<TaskSummary | null>(null)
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
    try {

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
      // Tarefas do dia já ordenadas por prioridade + resumo (pendente,
      // em andamento, concluída, urgente) numa chamada.
      supabase.rpc('housekeeping_kanban_view', { p_property_id: propertyId, p_date: today }),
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
    const kanban = tasksRes.data as { ok: boolean; tasks?: Omit<HkTask, 'property_id'>[]; summary?: TaskSummary } | null
    setTasks((kanban?.tasks ?? []).map(t => ({ ...t, property_id: propertyId })) as HkTask[])
    setTaskSummary(kanban?.summary ?? null)
    setStaff((staffRes.data ?? []) as StaffProfile[])
    } finally {
      setLoading(false)
    }
  }, [propertyId, authLoading, currentUser])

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


  const totalRooms = filtered.length
  const readyRooms = byColumn.clean.length + byColumn.inspected.length
  const readyPct = totalRooms > 0 ? Math.round((readyRooms / totalRooms) * 100) : 0
  const pendingTasks = tasks.filter(tk => tk.status !== 'done').length
  const doneTasks = tasks.length - pendingTasks
  const pendingDiscrepancy = discrepancy.filter(d => !d.verified).length
  // Skeleton só na primeira carga: recarregar depois de um drop mantém o
  // quadro montado pra que o card deslize entre colunas.
  const firstLoad = loading && rooms.length === 0

  return (
    <div className="page-enter">
      <Header title={t('housekeeping.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 py-8 space-y-6">
        {/* Cabeçalho */}
        <Reveal className="flex items-end justify-between gap-4 flex-wrap">
          <div className="min-w-0">
            <p className="kicker mb-2">Operação · Governança</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
              {t('housekeeping.title')}
            </h1>
            <p className="text-sm text-ink-400 mt-2 max-w-xl">{t('housekeeping.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="input !w-auto !rounded-full !py-2 !text-xs"
              aria-label={t('housekeeping.allTypes')}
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
                className="input !w-auto !rounded-full !py-2 !text-xs"
                aria-label={t('housekeeping.allFloors')}
              >
                <option value="">{t('housekeeping.allFloors')}</option>
                {floors.map(f => (
                  <option key={f} value={f}>{t('rooms.floor')} {f}</option>
                ))}
              </select>
            )}
          </div>
        </Reveal>

        {/* KPIs por estado */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {COLUMNS.map(c => (
            <StatTile
              key={c.id}
              status={c.id}
              label={t(`rooms.hk.${c.id}` as Parameters<typeof t>[0])}
              count={byColumn[c.id].length}
              total={totalRooms}
              icon={iconFor(c.id)}
            />
          ))}
        </div>

        {/* Distribuição — quanto do hotel está pronto */}
        <div className="glass px-5 py-4">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
            <span className="kicker">Quartos prontos</span>
            <span className="mono-label tabular-nums">
              {readyPct}% · {readyRooms} de {totalRooms}
            </span>
          </div>
          <div className="flex h-2 w-full gap-[3px] overflow-hidden rounded-full bg-bone-200" role="img"
            aria-label={`${readyRooms} de ${totalRooms} quartos prontos`}>
            {totalRooms > 0 && COLUMNS.map(c => {
              const pct = (byColumn[c.id].length / totalRooms) * 100
              if (pct === 0) return null
              return (
                <motion.div
                  key={c.id}
                  className={cn('h-full first:rounded-l-full last:rounded-r-full', HK_TONE[c.id].bar)}
                  initial={lite ? false : { width: 0 }}
                  animate={{ width: `${pct}%` }}
                  transition={{ duration: lite ? 0 : 0.7, ease: EASE }}
                />
              )
            })}
          </div>
          <div className="mt-3 flex items-center gap-4 flex-wrap">
            {COLUMNS.map(c => (
              <span key={c.id} className="inline-flex items-center gap-1.5 text-[11px] text-ink-400">
                <span className={cn('h-1.5 w-1.5 rounded-full', HK_TONE[c.id].bar)} />
                {t(`rooms.hk.${c.id}` as Parameters<typeof t>[0])}
              </span>
            ))}
          </div>
        </div>

        {/* Quadro */}
        {firstLoad ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4" aria-busy="true">
            {COLUMNS.map(c => (
              <div key={c.id} className="glass p-3 min-h-[420px] space-y-2">
                <div className="h-5 w-24 rounded-full bg-bone-100 skeleton-shimmer mb-4" />
                {[0, 1, 2].map(i => (
                  <div key={i} className="h-[84px] rounded-[14px] bg-bone-100 skeleton-shimmer" />
                ))}
              </div>
            ))}
          </div>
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
                animate={!lite}
              />
            ))}
          </div>
        )}

        <p className="mono-label !normal-case !tracking-normal">
          {t('housekeeping.dragHint')}
        </p>

        {/* ─── Tarefas de hoje ──────────────────────────────────────── */}
        <section className="space-y-3 pt-2">
          <Reveal className="flex items-end justify-between gap-3 flex-wrap">
            <div>
              <p className="kicker mb-1.5 inline-flex items-center gap-1.5">
                <ClipboardList size={12} strokeWidth={1.5} />
                Hoje
              </p>
              <h2 className="font-display text-[22px] leading-tight tracking-[-0.02em] text-ink-700">Tarefas do dia</h2>
              <p className="mono-label mt-1 tabular-nums">
                {taskSummary
                  ? `${taskSummary.pending} pendentes · ${taskSummary.in_progress} em andamento · ${taskSummary.completed} concluídas`
                  : `${pendingTasks} pendentes · ${doneTasks} concluídas`}
                {taskSummary && taskSummary.urgent > 0 && <span className="text-status-alert-text"> · {taskSummary.urgent} urgentes</span>}
              </p>
            </div>
            <button
              onClick={generateTasks}
              disabled={generatingTasks}
              className="cc-btn-secondary !px-4 !py-2 !text-xs"
            >
              {generatingTasks
                ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                : <Plus size={13} strokeWidth={1.5} />}
              {generatingTasks ? 'Gerando…' : 'Gerar tarefas do dia'}
            </button>
          </Reveal>

          {tasks.length === 0 ? (
            <div className="card-luxury">
              <EmptyState
                icon={<ClipboardList size={28} strokeWidth={1.5} />}
                title="Nenhuma tarefa hoje."
                description="Gere a lista a partir dos check-ins e check-outs do dia."
                className="!py-12"
              />
            </div>
          ) : (
            <div className="card-luxury divide-y divide-bone-100 overflow-hidden">
              {tasks.map(tk => {
                const room = roomById.get(tk.room_id)
                const assignee = tk.assigned_to ? staffById.get(tk.assigned_to) : null
                const isDone = tk.status === 'done'
                const isBusy = taskBusy === tk.id
                return (
                  <div key={tk.id} className={cn(
                    'px-4 py-3 flex items-center gap-3 text-sm flex-wrap md:flex-nowrap transition-opacity duration-mh-base ease-mh',
                    isDone && 'opacity-60',
                    isBusy && 'opacity-70',
                  )}>
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <span className={cn('h-2 w-2 rounded-full flex-shrink-0', PRIORITY_DOT[tk.priority],
                        tk.priority === 'urgent' && !isDone && 'animate-pulse-gentle')} />
                      <span className="font-display text-[17px] leading-none text-ink-700 w-12 flex-shrink-0 tabular-nums">
                        {room?.number ?? '—'}
                      </span>
                      <span className={cn('truncate', isDone ? 'text-ink-400 line-through' : 'text-ink-700')}>
                        {TASK_KIND_LABELS[tk.kind]}
                      </span>
                      <span className="mono-label !text-[10px] flex-shrink-0 tabular-nums">
                        ~{tk.estimated_minutes} min
                      </span>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {!isDone && (
                        <select
                          value={tk.assigned_to ?? ''}
                          onChange={(e) => assignTask(tk.id, e.target.value)}
                          disabled={isBusy}
                          className="input !w-auto !rounded-full !py-1.5 !text-xs max-w-[180px]"
                          aria-label="Camareira"
                        >
                          <option value="">Sem camareira</option>
                          {staff.map(s => (
                            <option key={s.id} value={s.id}>{s.name ?? s.id}</option>
                          ))}
                        </select>
                      )}
                      {isDone && assignee && (
                        <span className="text-[11px] text-sage-600 inline-flex items-center gap-1">
                          <CheckCircle2 size={12} strokeWidth={1.5} />
                          {(assignee.name ?? '—').split(' ')[0]}
                          {tk.actual_minutes && <span className="mono-label !text-[10px] ml-1">{tk.actual_minutes} min</span>}
                        </span>
                      )}
                      {!isDone && tk.status === 'pending' && (
                        <button
                          onClick={() => startTask(tk.id)}
                          disabled={isBusy}
                          className="cc-btn-ghost !px-3 !py-1.5 !text-xs"
                        >
                          <Play size={12} strokeWidth={1.5} />
                          Iniciar
                        </button>
                      )}
                      {!isDone && (
                        <button
                          onClick={() => completeTask(tk.id)}
                          disabled={isBusy}
                          className="cc-btn-secondary !px-3 !py-1.5 !text-xs"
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
          <section className="space-y-3 pt-2">
            <Reveal>
              <p className="kicker mb-1.5 inline-flex items-center gap-1.5 !text-mh-accent">
                <AlertTriangle size={12} strokeWidth={1.5} />
                Conferência
              </p>
              <h2 className="font-display text-[22px] leading-tight tracking-[-0.02em] text-ink-700">
                Checkouts do dia
              </h2>
              <p className="text-sm text-ink-400 mt-1 max-w-2xl">
                Passe em cada quarto para confirmar a saída do hóspede e o que ficou para trás.
              </p>
              <p className="mono-label mt-1 tabular-nums">
                {pendingDiscrepancy} pendente{pendingDiscrepancy === 1 ? '' : 's'} · {discrepancy.length} no total
              </p>
            </Reveal>
            <div className="card-luxury divide-y divide-bone-100 overflow-hidden">
              {discrepancy.map(d => {
                const hk = (['dirty', 'clean', 'inspected', 'out_of_service'] as const)
                  .find(s => s === d.housekeeping_status)
                return (
                  <div key={d.reservation_id} className="px-4 py-3 flex items-center gap-3 text-sm flex-wrap">
                    <span className="font-display text-[17px] leading-none text-ink-700 w-12 flex-shrink-0 tabular-nums">
                      {d.room_number}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-ink-700 truncate">{d.guest_name ?? '—'}</div>
                      <div className="mono-label !text-[10px] mt-0.5">
                        {d.confirmation_code}
                        {d.check_out_time && ` · saiu ${new Date(d.check_out_time).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}`}
                      </div>
                    </div>
                    <span className={cn(
                      'inline-flex items-center gap-1.5 text-[10.5px] font-medium px-2.5 py-1 rounded-full border flex-shrink-0',
                      hk ? HK_TONE[hk].chip : 'bg-bone-100 text-ink-500 border-bone-200',
                    )}>
                      <span className={cn('h-1.5 w-1.5 rounded-full', hk ? HK_TONE[hk].bar : 'bg-ink-200')} />
                      {d.housekeeping_status === 'dirty' ? 'Sujo · pendente' :
                       d.housekeeping_status === 'clean' ? 'Limpo · verificado' :
                       d.housekeeping_status === 'inspected' ? 'Inspeção' :
                       d.housekeeping_status}
                    </span>
                  </div>
                )
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

function iconFor(s: HousekeepingStatus) {
  if (s === 'clean') return <Sparkles size={14} strokeWidth={1.5} />
  if (s === 'inspected') return <ShieldCheck size={14} strokeWidth={1.5} />
  if (s === 'out_of_service') return <Wrench size={14} strokeWidth={1.5} />
  return <AlertTriangle size={14} strokeWidth={1.5} />
}

function StatTile({
  status, label, count, total, icon,
}: {
  status: HousekeepingStatus
  label: string
  count: number
  total: number
  icon: React.ReactNode
}) {
  const tone = HK_TONE[status]
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker inline-flex items-center gap-1.5 truncate">
          <span className={cn('h-1.5 w-1.5 rounded-full flex-shrink-0', tone.bar)} />
          {label}
        </span>
        <span className={cn('flex-shrink-0', tone.text)}>{icon}</span>
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <CountUp value={count} className="font-display text-[36px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
        <span className="mono-label tabular-nums">de {total}</span>
      </div>
    </div>
  )
}

function Column({
  col, tone, rooms, isOver, draggingId, updatingId,
  onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop,
  t, typeById, currentByRoom, guestById, animate,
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
  animate: boolean
}) {
  const hk = HK_TONE[col]
  return (
    <div
      onDragOver={(e) => onDragOver(e, col)}
      onDragLeave={() => onDragLeave(col)}
      onDrop={(e) => onDrop(e, col)}
      data-tone={tone}
      className={cn(
        'glass relative flex flex-col min-h-[420px] transition-shadow duration-mh-base ease-mh',
        isOver && 'ring-2 ring-sage-400/50 shadow-glass-lg',
      )}
    >
      {/* Lavagem verdigris enquanto um card paira sobre a coluna */}
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-0 rounded-[inherit] bg-sage-500/10 transition-opacity duration-mh-base ease-mh',
          isOver ? 'opacity-100' : 'opacity-0',
        )}
      />
      <div className="relative px-4 pt-4 pb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={cn('h-2 w-2 rounded-full flex-shrink-0', hk.bar)} />
          <span className="kicker !text-mh-ink-primary truncate">
            {t(`rooms.hk.${col}` as Parameters<typeof t>[0])}
          </span>
        </div>
        <span className={cn('inline-flex items-center gap-1 flex-shrink-0', hk.text)}>
          {iconFor(col)}
          <span className="font-mono text-[12px] tabular-nums text-ink-400">{rooms.length}</span>
        </span>
      </div>
      <div className="relative mx-4 cc-rule" />
      <div className="relative p-2.5 space-y-2 flex-1">
        {rooms.length === 0 ? (
          <div className={cn(
            'rounded-[14px] border border-dashed py-10 px-3 text-center transition-colors duration-mh-base ease-mh',
            isOver ? 'border-sage-400' : 'border-bone-300',
          )}>
            <p className="mono-label">{t('housekeeping.empty')}</p>
          </div>
        ) : (
          rooms.map(room => {
            const rt = typeById.get(room.roomTypeId)
            const cur = currentByRoom.get(room.id)
            const guest = cur?.res.primaryGuestId ? guestById.get(cur.res.primaryGuestId) : null
            const isDragging = draggingId === room.id
            const isUpdating = updatingId === room.id
            return (
              <motion.div
                key={room.id}
                layout={animate ? 'position' : false}
                layoutId={animate ? `hk-room-${room.id}` : undefined}
                transition={{ type: 'spring', stiffness: 380, damping: 34, mass: 0.8 }}
              >
                <div
                  draggable={!isUpdating}
                  onDragStart={(e) => onDragStart(e, room.id)}
                  onDragEnd={onDragEnd}
                  className={cn(
                    'card-luxury relative pl-5 pr-3 py-3 cursor-grab active:cursor-grabbing select-none',
                    'transition-opacity duration-mh-base ease-mh',
                    isDragging && 'opacity-40',
                    isUpdating && 'opacity-60 cursor-wait',
                  )}
                >
                  <span aria-hidden className={cn('absolute left-2 top-3 bottom-3 w-[3px] rounded-full', hk.bar)} />
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-display text-[24px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums">
                      {room.number}
                    </span>
                    {isUpdating ? (
                      <Loader2 size={13} strokeWidth={1.5} className="animate-spin text-ink-400" />
                    ) : (
                      <span className="mono-label !text-[10px]">{rt?.code ?? '—'}</span>
                    )}
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-400 flex-wrap">
                    <span className="inline-flex items-center gap-1">
                      <BedDouble size={12} strokeWidth={1.5} />
                      {t(`rooms.status.${room.status}` as Parameters<typeof t>[0])}
                    </span>
                    {room.floor && <span className="text-ink-300">· {t('rooms.floor')} {room.floor}</span>}
                  </div>
                  {guest && (
                    <div className="mt-1.5 text-[11px] text-sage-600 flex items-center gap-1 min-w-0">
                      <User size={12} strokeWidth={1.5} className="flex-shrink-0" />
                      <span className="truncate">{guest.fullName.split(' ')[0]}</span>
                    </div>
                  )}
                </div>
              </motion.div>
            )
          })
        )}
      </div>
    </div>
  )
}
