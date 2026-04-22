'use client'

// /manager/staff/schedule — weekly staff scheduling.
//
// D2 Phase 1 deliverable. Weekly column view Mon-Sun with shifts rendered
// per day. Click a day to add a shift, click an existing shift to edit
// or cancel. Multi-property aware: shifts are scoped to the currently
// active property (via DataContext, which already filters by pid).
//
// Deliberate simplicity: this is a LIST-per-day view, not a Gantt-style
// drag-drop grid. Grid can come in D2 Phase 1.5 if operators ask for it
// — list view covers the "who's working Friday 14h" lookup, which is
// 90% of the actual use case.

import { useMemo, useState } from 'react'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { getStaffRoleLabel } from '@/lib/utils'
import {
  Plus, X, ChevronLeft, ChevronRight, Calendar, Clock, User,
  CheckCircle2, XCircle, Circle, AlertCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import type { StaffShift, ShiftStatus } from '@/lib/types'

const STATUS_LABEL: Record<ShiftStatus, string> = {
  scheduled: 'Agendado',
  confirmed: 'Confirmado',
  completed: 'Concluído',
  no_show: 'Não compareceu',
  cancelled: 'Cancelado',
}

const STATUS_CLASS: Record<ShiftStatus, string> = {
  scheduled: 'bg-bone-100 text-ink-500 border-bone-200',
  confirmed: 'bg-sage-50 text-sage-600 border-sage-200',
  completed: 'bg-sage-100 text-sage-600 border-sage-300',
  no_show: 'bg-clay-50 text-clay-500 border-clay-200',
  cancelled: 'bg-bone-50 text-bone-500 border-bone-200 line-through',
}

function startOfWeek(d: Date): Date {
  const copy = new Date(d)
  const day = copy.getDay() // 0=Sun
  const diff = day === 0 ? -6 : 1 - day
  copy.setDate(copy.getDate() + diff)
  copy.setHours(0, 0, 0, 0)
  return copy
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function formatShiftTime(startsAt: Date, endsAt: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(startsAt.getHours())}:${pad(startsAt.getMinutes())}–${pad(endsAt.getHours())}:${pad(endsAt.getMinutes())}`
}

function formatDay(d: Date): string {
  const months = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
  return `${d.getDate()} ${months[d.getMonth()]}`
}

function weekdayLabel(d: Date): string {
  const names = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
  return names[d.getDay()]
}

export default function StaffSchedulePage() {
  const { t } = useTheme()
  const { currentUser } = useAuth()
  const { staff, shifts, addShift, removeShift, updateShift } = useData()

  const [weekStart, setWeekStart] = useState<Date>(() => startOfWeek(new Date()))
  const [addModal, setAddModal] = useState<{ date: Date } | null>(null)
  const [editShift, setEditShift] = useState<StaffShift | null>(null)

  const days = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekStart)
      d.setDate(weekStart.getDate() + i)
      return d
    })
  }, [weekStart])

  const shiftsByDay = useMemo(() => {
    const map = new Map<string, StaffShift[]>()
    for (const day of days) map.set(day.toDateString(), [])
    for (const s of shifts) {
      const key = s.startsAt.toDateString()
      if (map.has(key)) map.get(key)!.push(s)
    }
    // Sort each day's shifts by start time
    map.forEach((arr) => arr.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()))
    return map
  }, [shifts, days])

  const staffById = useMemo(() => {
    const m = new Map<string, (typeof staff)[number]>()
    for (const s of staff) m.set(s.id, s)
    return m
  }, [staff])

  function prevWeek() {
    const d = new Date(weekStart)
    d.setDate(d.getDate() - 7)
    setWeekStart(d)
  }
  function nextWeek() {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + 7)
    setWeekStart(d)
  }
  function thisWeek() {
    setWeekStart(startOfWeek(new Date()))
  }

  return (
    <div className="page-enter min-h-screen bg-cc-surface">
      <Header />

      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10">
        <header className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-8">
          <div>
            <p className="cc-kicker mb-3">Gestão de equipe · escala</p>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">
              Escala da <em className="text-clay-300 not-italic">semana</em>.
            </h1>
            <p className="text-[13px] text-cc-text-muted mt-3 max-w-2xl leading-relaxed">
              Turnos da propriedade ativa. Cada linha vira uma entrada em{' '}
              <code className="font-mono text-[11.5px]">staff_shifts</code> com evento{' '}
              <code className="font-mono text-[11.5px]">shift.scheduled</code> no audit log.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button onClick={prevWeek} className="cc-btn-ghost" aria-label="Semana anterior">
              <ChevronLeft size={14} strokeWidth={1.5} />
            </button>
            <button onClick={thisWeek} className="cc-btn-ghost text-[11.5px] font-mono">
              Hoje
            </button>
            <button onClick={nextWeek} className="cc-btn-ghost" aria-label="Próxima semana">
              <ChevronRight size={14} strokeWidth={1.5} />
            </button>
          </div>
        </header>

        {/* Week summary */}
        <p className="text-[12px] text-cc-text-muted font-mono mb-4">
          {formatDay(days[0])} – {formatDay(days[6])} · {shifts.filter(s =>
            s.startsAt >= days[0] && s.startsAt < new Date(days[6].getTime() + 24 * 3600 * 1000)
          ).length} turnos
        </p>

        {/* Week grid — 7 column days on desktop, stack on mobile */}
        <div className="grid grid-cols-1 md:grid-cols-7 gap-3 mb-8">
          {days.map((day) => {
            const dayShifts = shiftsByDay.get(day.toDateString()) || []
            const isToday = sameDay(day, new Date())
            return (
              <div
                key={day.toISOString()}
                className={`cc-card p-3 min-h-[180px] flex flex-col ${
                  isToday ? 'border-sage-300 bg-sage-50/40' : ''
                }`}
              >
                <div className="flex items-baseline justify-between mb-3">
                  <div>
                    <p className="cc-kicker">{weekdayLabel(day)}</p>
                    <p className={`font-display text-[16px] ${isToday ? 'text-sage-600' : 'text-ink-700'}`}>
                      {day.getDate()}
                    </p>
                  </div>
                  <button
                    onClick={() => setAddModal({ date: day })}
                    className="w-6 h-6 rounded-full bg-bone-100 hover:bg-bone-200 flex items-center justify-center transition-colors"
                    aria-label={`Adicionar turno ${formatDay(day)}`}
                  >
                    <Plus size={12} strokeWidth={1.5} className="text-ink-500" />
                  </button>
                </div>

                <ul className="space-y-1.5 flex-1">
                  {dayShifts.length === 0 ? (
                    <li className="text-[11px] text-bone-400 italic py-2 text-center">
                      sem turnos
                    </li>
                  ) : (
                    dayShifts.map((s) => {
                      const member = staffById.get(s.staffId)
                      return (
                        <li key={s.id}>
                          <button
                            onClick={() => setEditShift(s)}
                            className={`w-full text-left block rounded-cc-sm border px-2 py-1.5 text-[11.5px] hover:shadow-cc-sm transition duration-cc-fast ${STATUS_CLASS[s.status]}`}
                          >
                            <div className="font-medium truncate">
                              {member?.name ?? s.staffId}
                            </div>
                            <div className="font-mono text-[10.5px] mt-0.5 opacity-80">
                              {formatShiftTime(s.startsAt, s.endsAt)}
                              {s.role ? ` · ${s.role}` : ''}
                            </div>
                          </button>
                        </li>
                      )
                    })
                  )}
                </ul>
              </div>
            )
          })}
        </div>

        {/* Footer — link back */}
        <div className="flex items-center justify-between pt-4 border-t border-bone-200">
          <Link href="/manager/staff" className="cc-btn-ghost">
            <ChevronLeft size={13} strokeWidth={1.5} />
            Lista de staff
          </Link>
          <p className="text-[11px] text-cc-text-muted font-mono">
            {shifts.length} turnos carregados · últimos 7d + próximos 30d
          </p>
        </div>
      </div>

      {/* Add shift modal */}
      {addModal ? (
        <AddShiftModal
          date={addModal.date}
          staff={staff}
          currentUserId={currentUser?.id}
          onSave={(shift) => {
            addShift(shift)
            toast.success('Turno agendado')
            setAddModal(null)
          }}
          onCancel={() => setAddModal(null)}
        />
      ) : null}

      {/* Edit shift modal */}
      {editShift ? (
        <EditShiftModal
          shift={editShift}
          staffName={staffById.get(editShift.staffId)?.name}
          onStatusChange={(status) => {
            updateShift(editShift.id, { status })
            toast.success(`Marcado como ${STATUS_LABEL[status].toLowerCase()}`)
            setEditShift(null)
          }}
          onRemove={() => {
            if (!confirm('Cancelar este turno?')) return
            removeShift(editShift.id)
            toast.success('Turno removido')
            setEditShift(null)
          }}
          onClose={() => setEditShift(null)}
        />
      ) : null}
    </div>
  )
}

// ─── Add shift modal ────────────────────────────────────────────────

function AddShiftModal({
  date,
  staff,
  currentUserId,
  onSave,
  onCancel,
}: {
  date: Date
  staff: ReturnType<typeof useData>['staff']
  currentUserId: string | undefined
  onSave: (s: StaffShift) => void
  onCancel: () => void
}) {
  const activeStaff = staff.filter((s) => s.active !== false)
  const [staffId, setStaffId] = useState(activeStaff[0]?.id ?? '')
  const [startTime, setStartTime] = useState('08:00')
  const [endTime, setEndTime] = useState('17:00')
  const [role, setRole] = useState('')
  const [notes, setNotes] = useState('')

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!staffId) return

    const [sh, sm] = startTime.split(':').map(Number)
    const [eh, em] = endTime.split(':').map(Number)
    const startsAt = new Date(date)
    startsAt.setHours(sh, sm, 0, 0)
    const endsAt = new Date(date)
    endsAt.setHours(eh, em, 0, 0)
    // Handle overnight shift (22h-06h) — push end to next day.
    if (endsAt.getTime() <= startsAt.getTime()) {
      endsAt.setDate(endsAt.getDate() + 1)
    }

    onSave({
      id: `shift-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      propertyId: '', // filled by DataContext.addShift via pid
      staffId,
      startsAt,
      endsAt,
      role: role.trim() || undefined,
      status: 'scheduled',
      notes: notes.trim() || undefined,
      createdBy: currentUserId,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-700/30 backdrop-blur-sm flex items-center justify-center p-4" onClick={onCancel}>
      <div
        className="cc-card p-6 max-w-md w-full max-h-[90vh] overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <div>
            <p className="cc-kicker mb-1">Novo turno</p>
            <h2 className="font-display text-[22px] text-ink-700 leading-tight">
              {formatDay(date)}<em className="text-clay-300 not-italic">.</em>
            </h2>
          </div>
          <button onClick={onCancel} className="text-bone-400 hover:text-ink-500">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="cc-label">Colaborador</label>
            <select
              value={staffId}
              onChange={(e) => setStaffId(e.target.value)}
              className="cc-input"
              required
            >
              {activeStaff.length === 0 ? (
                <option value="">Nenhum staff cadastrado</option>
              ) : null}
              {activeStaff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.staffRole ? ` · ${getStaffRoleLabel(s.staffRole)}` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="cc-label">Início</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="cc-input font-mono"
                required
              />
            </div>
            <div>
              <label className="cc-label">Fim</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="cc-input font-mono"
                required
              />
            </div>
          </div>

          <div>
            <label className="cc-label">Função no turno (opcional)</label>
            <input
              type="text"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="ex: cozinha · jardim · plantão"
              className="cc-input"
            />
          </div>

          <div>
            <label className="cc-label">Observações (opcional)</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="cc-input resize-none"
              placeholder="Instruções especiais para esse turno…"
            />
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button type="submit" className="cc-btn-primary" disabled={!staffId}>
              Agendar
            </button>
            <button type="button" onClick={onCancel} className="cc-btn-ghost">
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ─── Edit shift modal ───────────────────────────────────────────────

function EditShiftModal({
  shift,
  staffName,
  onStatusChange,
  onRemove,
  onClose,
}: {
  shift: StaffShift
  staffName?: string
  onStatusChange: (status: ShiftStatus) => void
  onRemove: () => void
  onClose: () => void
}) {
  const statusIcons: Record<ShiftStatus, React.ReactNode> = {
    scheduled: <Circle size={13} strokeWidth={1.5} />,
    confirmed: <CheckCircle2 size={13} strokeWidth={1.5} />,
    completed: <CheckCircle2 size={13} strokeWidth={1.5} />,
    no_show: <AlertCircle size={13} strokeWidth={1.5} />,
    cancelled: <XCircle size={13} strokeWidth={1.5} />,
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-700/30 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="cc-card p-6 max-w-md w-full"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <div>
            <p className="cc-kicker mb-1">Turno</p>
            <h2 className="font-display text-[20px] text-ink-700 leading-tight">
              {staffName ?? shift.staffId}
            </h2>
          </div>
          <button onClick={onClose} className="text-bone-400 hover:text-ink-500">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <dl className="space-y-2 text-[13px] mb-6">
          <div className="flex items-center gap-3">
            <dt className="w-16 cc-kicker">Quando</dt>
            <dd className="text-ink-600 font-mono">
              {formatDay(shift.startsAt)} · {formatShiftTime(shift.startsAt, shift.endsAt)}
            </dd>
          </div>
          {shift.role ? (
            <div className="flex items-center gap-3">
              <dt className="w-16 cc-kicker">Função</dt>
              <dd className="text-ink-600">{shift.role}</dd>
            </div>
          ) : null}
          <div className="flex items-center gap-3">
            <dt className="w-16 cc-kicker">Status</dt>
            <dd>
              <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] ${STATUS_CLASS[shift.status]}`}>
                {statusIcons[shift.status]}
                {STATUS_LABEL[shift.status]}
              </span>
            </dd>
          </div>
          {shift.notes ? (
            <div className="flex items-start gap-3">
              <dt className="w-16 cc-kicker pt-0.5">Notas</dt>
              <dd className="text-ink-500 text-[12.5px]">{shift.notes}</dd>
            </div>
          ) : null}
        </dl>

        <p className="cc-kicker mb-3">Atualizar status</p>
        <div className="flex flex-wrap gap-2 mb-5">
          {(['confirmed', 'completed', 'no_show'] as ShiftStatus[]).map((st) => (
            <button
              key={st}
              onClick={() => onStatusChange(st)}
              disabled={shift.status === st}
              className={`px-3 py-1.5 rounded-cc-sm border text-[12px] ${
                shift.status === st
                  ? 'bg-sage-100 border-sage-300 text-sage-600 cursor-default'
                  : 'bg-white border-bone-300 text-ink-500 hover:border-ink-500'
              }`}
            >
              {STATUS_LABEL[st]}
            </button>
          ))}
        </div>

        <button
          onClick={onRemove}
          className="cc-btn-ghost text-clay-500 hover:text-clay-600 w-full justify-center"
        >
          Cancelar turno
        </button>
      </div>
    </div>
  )
}
