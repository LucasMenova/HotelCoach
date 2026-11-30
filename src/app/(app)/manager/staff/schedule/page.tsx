'use client'

/**
 * /manager/staff/schedule · agenda semanal de turnos.
 *
 * Refatorado em 2026-05-04: era 100% mock useData(). Agora real:
 * - SELECT staff_shifts WHERE property_id = current AND starts_at BETWEEN week
 * - INSERT pra adicionar turno
 * - UPDATE pra mudar status (confirmed, completed, no_show, cancelled)
 *
 * Visão Mon-Sun, click no dia adiciona turno (modal). Click no turno
 * abre painel de edição.
 */

import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft, Plus, ChevronLeft, ChevronRight, Calendar, Clock,
  User, CheckCircle2, XCircle, Circle, AlertCircle, Trash2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Reveal } from '@/components/fx/Motion'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Shift = {
  id: string
  staff_id: string
  starts_at: string
  ends_at: string
  role: string | null
  status: 'scheduled' | 'confirmed' | 'completed' | 'no_show' | 'cancelled'
  notes: string | null
  // joined
  staff_name?: string
  staff_role?: string
}

type StaffOption = {
  id: string
  name: string
  staff_role: string | null
}

const STATUS_LABEL: Record<Shift['status'], string> = {
  scheduled: 'Agendado', confirmed: 'Confirmado', completed: 'Concluído',
  no_show: 'Faltou', cancelled: 'Cancelado',
}

const STATUS_TONE: Record<Shift['status'], string> = {
  // Células translúcidas: tinta da paleta com alpha (claro, escuro e lite)
  scheduled: 'bg-ink-300/10 text-ink-600 border-ink-300/25',
  confirmed: 'bg-sage-500/10 text-sage-700 border-sage-300/50',
  completed: 'bg-sage-500/20 text-sage-700 border-sage-300/60',
  no_show:   'bg-alert-soft/10 text-status-alert-text border-status-alert-border',
  cancelled: 'bg-transparent text-ink-400 border-dashed border-ink-300/30 line-through',
}

const WEEKDAYS = ['SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB', 'DOM']

function startOfWeek(d: Date): Date {
  const copy = new Date(d)
  copy.setHours(0, 0, 0, 0)
  const day = copy.getDay()
  const diff = day === 0 ? -6 : 1 - day
  copy.setDate(copy.getDate() + diff)
  return copy
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function StaffSchedulePage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()))
  const [shifts, setShifts] = useState<Shift[]>([])
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [showAdd, setShowAdd] = useState<{ date: string } | null>(null)
  const [editing, setEditing] = useState<Shift | null>(null)

  const weekEnd = useMemo(() => {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + 7)
    return d
  }, [weekStart])

  const days = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekStart)
      d.setDate(d.getDate() + i)
      return d
    })
  }, [weekStart])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [sRes, pRes] = await Promise.all([
        supabase
          .from('staff_shifts')
          .select(`
            *,
            profiles!staff_shifts_staff_id_fkey(name, staff_role)
          `)
          .eq('property_id', propertyId)
          .gte('starts_at', weekStart.toISOString())
          .lt('starts_at', weekEnd.toISOString())
          .order('starts_at'),
        supabase
          .from('profiles')
          .select('id, name, staff_role')
          .eq('property_id', propertyId)
          .eq('active', true)
          .neq('role', 'guest')
          .order('name'),
      ])
      if (sRes.data) {
        const rows: Shift[] = (sRes.data as any[]).map(r => ({
          ...r,
          staff_name: r.profiles?.name,
          staff_role: r.profiles?.staff_role,
        }))
        setShifts(rows)
      }
      if (pRes.data) setStaffOptions(pRes.data as StaffOption[])
    } finally {
      setLoading(false)
    }
  }, [propertyId, weekStart, weekEnd])

  usePageBootstrap(load, setLoading)

  async function setStatus(shiftId: string, status: Shift['status']) {
    setBusy(shiftId)
    const { error } = await supabase.from('staff_shifts').update({ status }).eq('id', shiftId)
    setBusy(null)
    if (error) { toast.error(error.message); return }
    toast.success(STATUS_LABEL[status])
    setEditing(null)
    await load()
  }

  async function deleteShift(shiftId: string) {
    const ok = await confirm({
      title: tt('schedule.deleteTitle', 'Cancelar turno?'),
      description: tt('schedule.deleteDesc', 'Marca como cancelado. O turno some da agenda mas fica no histórico.'),
      confirmLabel: tt('schedule.deleteAction', 'Cancelar turno'),
      variant: 'danger',
    })
    if (!ok) return
    setBusy(shiftId)
    const { error } = await supabase.from('staff_shifts').update({ status: 'cancelled' }).eq('id', shiftId)
    setBusy(null)
    if (error) { toast.error(error.message); return }
    toast.success(tt('schedule.deleted', 'Turno cancelado'))
    setEditing(null)
    await load()
  }

  function shiftWeek(delta: number) {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + delta * 7)
    setWeekStart(d)
  }

  function shiftsOfDay(date: Date): Shift[] {
    const dateIso = ymd(date)
    return shifts.filter(s => s.starts_at.slice(0, 10) === dateIso)
  }

  const totals = useMemo(() => {
    const total = shifts.length
    const confirmed = shifts.filter(s => s.status === 'confirmed' || s.status === 'completed').length
    const noShow = shifts.filter(s => s.status === 'no_show').length
    return { total, confirmed, noShow }
  }, [shifts])

  const weekRangeLabel = useMemo(() => {
    const startStr = weekStart.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })
    const lastDay = new Date(weekStart)
    lastDay.setDate(lastDay.getDate() + 6)
    const endStr = lastDay.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })
    return `${startStr} — ${endStr}`
  }, [weekStart])

  const todayIso = ymd(new Date())

  return (
    <div className="page-enter">
      <Header title={tt('schedule.title', 'Escala da equipe')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link
          href="/manager/staff"
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-3"
        >
          <ArrowLeft size={13} strokeWidth={1.5} />
          {tt('schedule.backToTeam', 'Equipe')}
        </Link>

        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">Pessoas · escala semanal</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2">
              {tt('schedule.title', 'Escala da equipe')}
            </h1>
            <p className="text-sm text-ink-400 mt-2">
              <span className="font-mono tabular-nums">{totals.total}</span> turnos
              {' · '}<span className="font-mono tabular-nums">{totals.confirmed}</span> confirmados
              {totals.noShow > 0 && (
                <> · <span className="font-mono tabular-nums text-status-alert-text">{totals.noShow}</span> <span className="text-status-alert-text">faltas</span></>
              )}
            </p>
          </div>

          <div className="glass-subtle !rounded-full flex items-center gap-1 p-1">
            <button
              onClick={() => shiftWeek(-1)}
              aria-label="Semana anterior"
              className="p-2 rounded-full hover:bg-sage-500/10 text-ink-500 transition-colors duration-mh-fast ease-mh tap-press"
            >
              <ChevronLeft size={16} strokeWidth={1.5} />
            </button>
            <div key={weekRangeLabel} className="font-mono text-[12px] text-ink-700 tabular-nums min-w-[170px] text-center animate-fade-in">
              {weekRangeLabel}
            </div>
            <button
              onClick={() => shiftWeek(1)}
              aria-label="Próxima semana"
              className="p-2 rounded-full hover:bg-sage-500/10 text-ink-500 transition-colors duration-mh-fast ease-mh tap-press"
            >
              <ChevronRight size={16} strokeWidth={1.5} />
            </button>
            <button
              onClick={() => setWeekStart(startOfWeek(new Date()))}
              className="text-xs px-3 py-1.5 rounded-full hover:bg-sage-500/10 text-ink-600 transition-colors duration-mh-fast ease-mh tap-press"
            >
              {tt('common.thisWeek', 'Esta semana')}
            </button>
          </div>
        </Reveal>

        {/* 7 day grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-7 gap-2" aria-busy="true">
            {Array.from({ length: 7 }).map((_, i) => <div key={i} className="h-[220px] rounded-[20px] skeleton-shimmer" />)}
            <p className="mono-label text-center md:col-span-2 lg:col-span-7">{tt('common.loading', 'Carregando…')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-7 gap-2">
            {days.map((d, i) => {
              const dayShifts = shiftsOfDay(d)
              const isToday = ymd(d) === todayIso
              const weekend = i >= 5
              return (
                <div
                  key={i}
                  className={cn(
                    'card-luxury p-3 min-h-[220px] flex flex-col',
                    weekend && '!bg-[color:var(--glass-bg-subtle)]',
                    isToday && 'liquid-edge !border-sage-300',
                  )}
                >
                  <div className="flex items-start justify-between mb-3">
                    <div>
                      <div className={cn('mono-label', isToday && '!text-sage-700')}>
                        {WEEKDAYS[i]}
                      </div>
                      <div className={cn(
                        'mt-1.5 inline-flex h-9 min-w-[36px] items-center justify-center rounded-full px-1.5 font-display text-[22px] tabular-nums leading-none',
                        isToday ? 'bg-sage-500 text-bone-50' : 'text-ink-700',
                      )}>
                        {d.getDate()}
                      </div>
                    </div>
                    <button
                      onClick={() => setShowAdd({ date: ymd(d) })}
                      aria-label={tt('schedule.addShift', 'Adicionar turno')}
                      className="p-1.5 rounded-full hover:bg-sage-500/10 text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast ease-mh tap-press"
                      title={tt('schedule.addShift', 'Adicionar turno')}
                    >
                      <Plus size={14} strokeWidth={1.5} />
                    </button>
                  </div>

                  {dayShifts.length === 0 ? (
                    <button
                      onClick={() => setShowAdd({ date: ymd(d) })}
                      className="flex-1 flex flex-col items-center justify-center gap-1 rounded-[14px] border border-dashed border-ink-300/30 text-ink-400 hover:text-ink-600 hover:border-sage-300 hover:bg-sage-500/5 transition-colors duration-mh-fast ease-mh"
                    >
                      <Plus size={14} strokeWidth={1.5} />
                      <span className="font-mono text-[10px] uppercase tracking-[0.08em]">{tt('schedule.noShifts', 'Sem turnos.')}</span>
                    </button>
                  ) : (
                    <div className="space-y-1.5 flex-1">
                      {dayShifts.map(s => (
                        <ShiftPill
                          key={s.id}
                          shift={s}
                          onClick={() => setEditing(s)}
                          dim={busy === s.id}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* Add modal */}
        {showAdd && (
          <AddShiftModal
            date={showAdd.date}
            staff={staffOptions}
            propertyId={propertyId}
            onClose={() => setShowAdd(null)}
            onAdded={async () => { setShowAdd(null); await load() }}
          />
        )}

        {/* Edit modal */}
        {editing && (
          <EditShiftModal
            shift={editing}
            onClose={() => setEditing(null)}
            onStatus={(st) => setStatus(editing.id, st)}
            onDelete={() => deleteShift(editing.id)}
            busy={busy === editing.id}
          />
        )}

        <ConfirmHost />
      </div>
    </div>
  )
}

function ShiftPill({
  shift, onClick, dim,
}: { shift: Shift; onClick: () => void; dim?: boolean }) {
  const start = new Date(shift.starts_at).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })
  const end = new Date(shift.ends_at).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })
  return (
    <button
      onClick={onClick}
      disabled={dim}
      className={cn(
        'w-full text-left px-2.5 py-2 rounded-[12px] border hover-lift tap-press transition-[background-color,border-color,opacity] duration-mh-fast ease-mh hover:brightness-[1.03]',
        STATUS_TONE[shift.status],
        dim && 'opacity-50',
      )}
    >
      <div className="flex items-center gap-1 text-[10px] font-mono tabular-nums">
        <Clock size={10} strokeWidth={1.5} />
        {start}–{end}
      </div>
      <div className="text-[12px] font-medium mt-1 truncate text-ink-700">
        {shift.staff_name ?? '—'}
      </div>
      {shift.role && (
        <div className="text-[10px] truncate opacity-70">
          {shift.role}
        </div>
      )}
    </button>
  )
}

function AddShiftModal({
  date, staff, propertyId, onClose, onAdded,
}: {
  date: string
  staff: StaffOption[]
  propertyId: string | undefined
  onClose: () => void
  onAdded: () => void
}) {
  const { tt } = useTheme()
  const [staffId, setStaffId] = useState(staff[0]?.id ?? '')
  const [start, setStart] = useState('09:00')
  const [end, setEnd] = useState('17:00')
  const [role, setRole] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)

  const dateLabel = new Date(date + 'T12:00:00').toLocaleDateString(getBcpLocaleNow(), {
    weekday: 'long', day: '2-digit', month: 'long',
  })

  async function submit() {
    if (!staffId) { toast.error(tt('schedule.pickStaff', 'Selecione um membro')); return }
    if (!propertyId) return
    setBusy(true)
    const id = `shift-${Date.now()}`
    const { error } = await supabase.from('staff_shifts').insert({
      id,
      property_id: propertyId,
      staff_id: staffId,
      starts_at: `${date}T${start}:00`,
      ends_at: `${date}T${end}:00`,
      role: role.trim() || null,
      status: 'scheduled',
      notes: notes.trim() || null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('schedule.added', 'Turno adicionado'))
    onAdded()
  }

  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title={tt('schedule.addShift', 'Adicionar turno')}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="cc-btn-ghost">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !staffId}
            className="cc-btn-primary"
          >
            {busy ? tt('common.saving', 'Salvando…') : tt('common.add', 'Adicionar')}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="kicker first-letter:uppercase">
          {dateLabel}
        </div>

        <label className="block">
          <span className="cc-label">
            {tt('schedule.staff', 'Membro')}
          </span>
          <select
            value={staffId}
            onChange={e => setStaffId(e.target.value)}
            className="input !py-2.5 !text-sm"
          >
            {staff.length === 0 && <option value="">— sem membros —</option>}
            {staff.map(s => (
              <option key={s.id} value={s.id}>{s.name}{s.staff_role ? ` · ${s.staff_role}` : ''}</option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="cc-label">
              {tt('schedule.start', 'Início')}
            </span>
            <input type="time" value={start} onChange={e => setStart(e.target.value)}
              className="input !py-2.5 !text-sm font-mono tabular-nums" />
          </label>
          <label className="block">
            <span className="cc-label">
              {tt('schedule.end', 'Fim')}
            </span>
            <input type="time" value={end} onChange={e => setEnd(e.target.value)}
              className="input !py-2.5 !text-sm font-mono tabular-nums" />
          </label>
        </div>

        <label className="block">
          <span className="cc-label">
            {tt('schedule.roleOverride', 'Função (opcional)')}
          </span>
          <input
            type="text"
            value={role}
            onChange={e => setRole(e.target.value)}
            placeholder={tt('schedule.rolePlaceholder', 'Ex: Recepção noturna')}
            className="input !py-2.5 !text-sm"
          />
        </label>

        <label className="block">
          <span className="cc-label">
            {tt('schedule.notes', 'Notas (opcional)')}
          </span>
          <textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            rows={2}
            placeholder={tt('schedule.notesPlaceholder', 'Ex: cobertura do João que tirou folga')}
            className="input !py-2.5 !text-sm resize-none"
          />
        </label>
      </div>
    </Modal>
  )
}

function EditShiftModal({
  shift, onClose, onStatus, onDelete, busy,
}: {
  shift: Shift
  onClose: () => void
  onStatus: (status: Shift['status']) => void
  onDelete: () => void
  busy: boolean
}) {
  const { tt } = useTheme()
  const start = new Date(shift.starts_at)
  const end = new Date(shift.ends_at)
  const dateLabel = start.toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'long' })
  const timeLabel = `${start.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })} → ${end.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}`

  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title={shift.staff_name ?? 'Turno'}
      size="sm"
      footer={
        <div className="flex items-center justify-between w-full gap-2 flex-wrap">
          <button
            onClick={onDelete}
            disabled={busy || shift.status === 'cancelled'}
            className="text-xs px-3 py-1.5 -ml-3 rounded-full text-ink-400 hover:text-alert-soft hover:bg-alert-soft/10 disabled:opacity-30 transition-colors duration-mh-fast ease-mh inline-flex items-center gap-1"
          >
            <Trash2 size={12} strokeWidth={1.5} />
            {tt('schedule.cancelShift', 'Cancelar turno')}
          </button>
          <button
            onClick={onClose}
            disabled={busy}
            className="cc-btn-ghost"
          >
            {tt('common.close', 'Fechar')}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <div>
          <div className="kicker first-letter:uppercase">
            {dateLabel}
          </div>
          <div className="font-display text-[26px] leading-tight text-ink-700 tabular-nums mt-1.5">{timeLabel}</div>
          {shift.role && <div className="text-[12px] text-ink-500 mt-1">{shift.role}</div>}
          {shift.notes && <div className="text-[12px] text-ink-400 mt-1 italic">{shift.notes}</div>}
        </div>

        <div>
          <p className="cc-label !mb-2">
            {tt('schedule.status', 'Status')}
          </p>
          <div className="grid grid-cols-2 gap-2">
            {([
              { id: 'scheduled' as const, label: 'Agendado', icon: <Circle size={12} strokeWidth={1.5} /> },
              { id: 'confirmed' as const, label: 'Confirmado', icon: <CheckCircle2 size={12} strokeWidth={1.5} /> },
              { id: 'completed' as const, label: 'Concluído', icon: <CheckCircle2 size={12} strokeWidth={1.5} /> },
              { id: 'no_show' as const, label: 'Faltou', icon: <AlertCircle size={12} strokeWidth={1.5} /> },
            ]).map(opt => (
              <button
                key={opt.id}
                onClick={() => onStatus(opt.id)}
                disabled={busy || shift.status === opt.id}
                className={cn(
                  'inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs rounded-full border tap-press transition-colors duration-mh-fast ease-mh',
                  shift.status === opt.id
                    ? (opt.id === 'no_show'
                      ? 'bg-alert-soft text-bone-50 border-alert-soft'
                      : 'bg-sage-500 text-bone-50 border-sage-500')
                    : 'text-ink-600 border-cc-border hover:border-sage-300 hover:bg-sage-500/5',
                  busy && 'opacity-50',
                )}
              >
                {opt.icon}
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}
