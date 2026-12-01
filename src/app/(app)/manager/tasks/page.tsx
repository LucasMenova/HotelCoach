'use client'

/**
 * /manager/tasks · tarefas operacionais (housekeeping_tasks).
 *
 * Refatorado em 2026-05-04: era mock useData(checklists). Agora real:
 *   - SELECT housekeeping_tasks WHERE property_id = current
 *   - INSERT pra criar tarefa (atribuir a staff)
 *   - UPDATE status (pending → in_progress → done)
 *
 * Filtros: pendente / hoje / atribuídas a mim / todas.
 *
 * Visual: Design System v3 "Liquid Glass". A lista fica montada durante
 * recargas (skeleton só na primeira carga) pra que a troca de status
 * anime no lugar em vez de piscar.
 */

import { useCallback, useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import {
  CheckCircle2, Plus, AlertTriangle, User, Calendar, Play, SkipForward, ListChecks,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Task = {
  id: string
  property_id: string
  room_id: string | null
  kind: string
  status: 'pending' | 'in_progress' | 'done' | 'skipped' | 'blocked'
  priority: 'urgent' | 'high' | 'normal' | 'low'
  scheduled_for: string
  notes: string | null
  assigned_to: string | null
  assigned_to_name: string | null
  started_at: string | null
  completed_at: string | null
  created_at: string
}

type StaffOption = {
  id: string
  name: string
  staff_role: string | null
}

const KIND_LABEL: Record<string, string> = {
  stayover: 'Diária', departure: 'Turn-over', turn_down: 'Cobertura',
  deep_clean: 'Limpeza profunda', inspection: 'Vistoria', maintenance: 'Manutenção',
  laundry: 'Lavanderia', amenities: 'Amenities',
}

const CHIP = 'inline-flex items-center gap-1.5 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap'

const STATUS_TONE: Record<Task['status'], string> = {
  pending:     'bg-bone-100 text-ink-500 border-bone-200',
  in_progress: 'bg-clay-50 text-clay-600 border-clay-200',
  done:        'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  blocked:     'bg-status-alert-soft text-status-alert-text border-status-alert-border',
  skipped:     'bg-bone-100 text-ink-400 border-bone-200',
}

const STATUS_LABEL: Record<Task['status'], string> = {
  pending: 'Pendente', in_progress: 'Em andamento', done: 'Concluída',
  blocked: 'Bloqueada', skipped: 'Pulada',
}

const PRIORITY_DOT: Record<Task['priority'], string> = {
  urgent: 'bg-alert-soft animate-pulse-gentle',
  high:   'bg-clay-400',
  normal: 'bg-sage-500',
  low:    'bg-ink-200',
}

const PRIORITY_LABEL: Record<Task['priority'], string> = {
  low: 'Baixa', normal: 'Normal', high: 'Alta', urgent: 'Urgente',
}

const EASE = [0.2, 0.8, 0.2, 1] as const

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

type Filter = 'today' | 'pending' | 'mine' | 'all'

export default function TasksPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion
  const propertyId = currentProperty?.id

  const [tasks, setTasks] = useState<Task[]>([])
  const [staff, setStaff] = useState<StaffOption[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('today')
  const [showAdd, setShowAdd] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [tRes, sRes] = await Promise.all([
        supabase
          .from('housekeeping_tasks')
          .select(`
            *,
            profiles!housekeeping_tasks_assigned_to_fkey(name)
          `)
          .eq('property_id', propertyId)
          .order('scheduled_for', { ascending: false })
          .order('priority', { ascending: false })
          .limit(200),
        supabase
          .from('profiles')
          .select('id, name, staff_role')
          .eq('property_id', propertyId)
          .eq('active', true)
          .neq('role', 'guest')
          .order('name'),
      ])
      if (tRes.data) {
        const rows: Task[] = (tRes.data as any[]).map(r => ({
          ...r,
          assigned_to_name: r.profiles?.name ?? null,
        }))
        setTasks(rows)
      }
      if (sRes.data) setStaff(sRes.data as StaffOption[])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  async function setStatus(t: Task, status: Task['status']) {
    setBusyId(t.id)
    const updates: Record<string, unknown> = { status }
    if (status === 'in_progress') {
      updates.started_at = new Date().toISOString()
      if (currentUser?.id && !t.assigned_to) updates.assigned_to = currentUser.id
    }
    if (status === 'done') updates.completed_at = new Date().toISOString()
    const { error } = await supabase.from('housekeeping_tasks').update(updates).eq('id', t.id)
    setBusyId(null)
    if (error) { toast.error(error.message); return }
    toast.success(STATUS_LABEL[status])
    await load()
  }

  const today = ymd(new Date())
  const filtered = useMemo(() => {
    return tasks.filter(t => {
      if (filter === 'today') return t.scheduled_for === today
      if (filter === 'pending') return t.status === 'pending' || t.status === 'in_progress'
      if (filter === 'mine') return t.assigned_to === currentUser?.id
      return true
    })
  }, [tasks, filter, today, currentUser])

  const counts = {
    today: tasks.filter(t => t.scheduled_for === today).length,
    pending: tasks.filter(t => t.status === 'pending' || t.status === 'in_progress').length,
    mine: tasks.filter(t => t.assigned_to === currentUser?.id).length,
    all: tasks.length,
    done: tasks.filter(t => t.status === 'done' && t.scheduled_for === today).length,
  }

  const todayPct = counts.today > 0 ? Math.round((counts.done / counts.today) * 100) : 0

  const filters: Array<{ id: Filter; label: string; count: number }> = [
    { id: 'today',   label: 'Hoje',      count: counts.today },
    { id: 'pending', label: 'Pendentes', count: counts.pending },
    { id: 'mine',    label: 'Minhas',    count: counts.mine },
    { id: 'all',     label: 'Todas',     count: counts.all },
  ]

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('tasks.title', 'Tarefas')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <p className="kicker mb-2">Operação · Equipe</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
              {tt('tasks.title', 'Tarefas')}
            </h1>
            <p className="mono-label mt-2.5 tabular-nums">
              {counts.today} hoje · {counts.done} concluídas · {counts.pending} pendentes
            </p>
          </div>
          <button onClick={() => setShowAdd(true)} className="cc-btn-primary">
            <Plus size={15} strokeWidth={1.5} />
            {tt('tasks.new', 'Nova tarefa')}
          </button>
        </Reveal>

        {/* Progresso do dia */}
        {counts.today > 0 && (
          <div className="glass px-5 py-4">
            <div className="flex items-end justify-between gap-3 flex-wrap mb-3">
              <div>
                <p className="kicker mb-1">Hoje</p>
                <p className="flex items-baseline gap-2">
                  <CountUp value={counts.done} className="font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
                  <span className="text-sm text-ink-400">de {counts.today} concluídas</span>
                </p>
              </div>
              <span className="mono-label tabular-nums">{todayPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-bone-200">
              <motion.div
                className={cn('h-full rounded-full', todayPct >= 100 ? 'bg-sage-500' : 'bg-gradient-to-r from-clay-400 to-clay-300')}
                initial={lite ? false : { width: 0 }}
                animate={{ width: `${todayPct}%` }}
                transition={{ duration: lite ? 0 : 0.8, ease: EASE }}
              />
            </div>
          </div>
        )}

        {/* Filtros */}
        <div role="tablist" aria-label="Filtrar tarefas"
          className="glass-subtle rounded-full p-1 inline-flex items-center gap-0.5 max-w-full overflow-x-auto">
          {filters.map(f => {
            const active = filter === f.id
            return (
              <button
                key={f.id}
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f.id)}
                className={cn(
                  'relative inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs rounded-full whitespace-nowrap',
                  'transition-colors duration-mh-fast ease-mh tap-press',
                  active ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-mh-ink-primary',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="tasks-filter-pill"
                    aria-hidden
                    className="absolute inset-0 rounded-full mh-nav-pill"
                    transition={lite ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
                  />
                )}
                <span className="relative">{f.label}</span>
                <span className={cn(
                  'relative font-mono text-[10px] tabular-nums px-1.5 py-px rounded-full',
                  active ? 'bg-sage-100 text-sage-700' : 'text-ink-300',
                )}>{f.count}</span>
              </button>
            )
          })}
        </div>

        {/* Lista */}
        {loading && tasks.length === 0 ? (
          <div className="card-luxury p-4 space-y-2" aria-busy="true">
            {[0, 1, 2, 3, 4].map(i => (
              <div key={i} className="h-[76px] rounded-[14px] bg-bone-100 skeleton-shimmer" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<ListChecks size={28} strokeWidth={1.5} />}
              title="Nada pendente aqui."
              meta={`${counts.all} tarefas no total`}
            />
          </div>
        ) : (
          <div className="card-luxury divide-y divide-bone-100 overflow-hidden stagger-in">
            {filtered.map(t => (
              <TaskRow key={t.id} task={t} busy={busyId === t.id} onSetStatus={(s) => setStatus(t, s)} />
            ))}
          </div>
        )}

        <NewTaskModal
          open={showAdd}
          onClose={() => setShowAdd(false)}
          onAdded={async () => { setShowAdd(false); await load() }}
          staff={staff}
          propertyId={propertyId}
        />
      </div>
    </div>
  )
}

function TaskRow({
  task, busy, onSetStatus,
}: { task: Task; busy: boolean; onSetStatus: (s: Task['status']) => void }) {
  const isOverdue = task.scheduled_for < ymd(new Date()) && task.status !== 'done'
  const isDone = task.status === 'done'
  return (
    <div className={cn(
      'px-4 md:px-5 py-4 flex items-start gap-3.5 transition-opacity duration-mh-base ease-mh',
      busy && 'opacity-50',
      isDone && 'opacity-60',
    )}>
      <span className={cn('w-2 h-2 rounded-full mt-2 flex-shrink-0', PRIORITY_DOT[task.priority])}
        title={PRIORITY_LABEL[task.priority]} />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div className="flex-1 min-w-0">
            <p className={cn(
              'text-sm font-medium transition-colors duration-mh-base ease-mh',
              isDone ? 'text-ink-400 line-through decoration-ink-200' : 'text-ink-700',
            )}>
              {KIND_LABEL[task.kind] ?? task.kind}
              {task.room_id && (
                <span className="font-normal text-ink-400 ml-1.5">
                  · quarto <span className="font-mono tabular-nums">{task.room_id.replace('rm-', '')}</span>
                </span>
              )}
            </p>
            <div className="flex items-center gap-3 text-[11px] text-ink-400 mt-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                <Calendar size={12} strokeWidth={1.5} />
                {new Date(task.scheduled_for + 'T12:00:00').toLocaleDateString(getBcpLocaleNow(), {
                  weekday: 'short', day: '2-digit', month: 'short',
                })}
              </span>
              {task.assigned_to_name && (
                <span className="inline-flex items-center gap-1">
                  <User size={12} strokeWidth={1.5} />
                  {task.assigned_to_name.split(' ')[0]}
                </span>
              )}
              {isOverdue && (
                <span className="inline-flex items-center gap-1 text-status-alert-text font-medium">
                  <AlertTriangle size={12} strokeWidth={1.5} />
                  Atrasada
                </span>
              )}
            </div>
            {task.notes && (
              <p className="text-[12px] text-ink-400 mt-1.5 leading-relaxed">{task.notes}</p>
            )}
          </div>
          <span className={cn(CHIP, STATUS_TONE[task.status])}>
            {STATUS_LABEL[task.status]}
          </span>
        </div>
        {task.status !== 'done' && task.status !== 'skipped' && (
          <div className="flex items-center gap-1.5 mt-3">
            {task.status === 'pending' && (
              <button
                onClick={() => onSetStatus('in_progress')}
                disabled={busy}
                className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs"
              >
                <Play size={12} strokeWidth={1.5} />
                Iniciar
              </button>
            )}
            {task.status === 'in_progress' && (
              <button
                onClick={() => onSetStatus('done')}
                disabled={busy}
                className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs !text-mh-brand"
              >
                <CheckCircle2 size={12} strokeWidth={1.5} />
                Concluir
              </button>
            )}
            <button
              onClick={() => onSetStatus('skipped')}
              disabled={busy}
              className="cc-btn-ghost !px-3 !py-1.5 !text-xs"
            >
              <SkipForward size={12} strokeWidth={1.5} />
              Pular
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function NewTaskModal({
  open, onClose, onAdded, staff, propertyId,
}: {
  open: boolean
  onClose: () => void
  onAdded: () => void
  staff: StaffOption[]
  propertyId: string | undefined
}) {
  const { tt } = useTheme()
  const [kind, setKind] = useState('stayover')
  const [room, setRoom] = useState('')
  const [assignedTo, setAssignedTo] = useState('')
  const [priority, setPriority] = useState<Task['priority']>('normal')
  const [date, setDate] = useState(ymd(new Date()))
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!propertyId) return
    setBusy(true)
    const id = `hkt-${Date.now()}`
    const { error } = await supabase.from('housekeeping_tasks').insert({
      id,
      property_id: propertyId,
      room_id: room.trim() || null,
      kind,
      status: 'pending',
      priority,
      scheduled_for: date,
      notes: notes.trim() || null,
      assigned_to: assignedTo || null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('tasks.added', 'Tarefa criada'))
    setRoom(''); setAssignedTo(''); setNotes(''); setPriority('normal')
    onAdded()
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={tt('tasks.new', 'Nova tarefa')}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="cc-btn-ghost">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button onClick={submit} disabled={busy} className="cc-btn-primary">
            {busy ? tt('common.saving', 'Salvando…') : tt('common.add', 'Adicionar')}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Tipo">
          <select value={kind} onChange={e => setKind(e.target.value)} className="input">
            {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quarto (opcional)">
            <input type="text" value={room} onChange={e => setRoom(e.target.value)}
              placeholder="rm-201"
              className="input font-mono" />
          </Field>
          <Field label="Data">
            <input type="date" value={date} onChange={e => setDate(e.target.value)}
              className="input font-mono" />
          </Field>
        </div>
        <Field label="Atribuir a (opcional)">
          <select value={assignedTo} onChange={e => setAssignedTo(e.target.value)} className="input">
            <option value="">Quem iniciar assume</option>
            {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <div>
          <span className="cc-label">Prioridade</span>
          <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Prioridade">
            {(['low', 'normal', 'high', 'urgent'] as const).map(p => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={priority === p}
                onClick={() => setPriority(p)}
                className={cn(
                  'inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs rounded-full border tap-press',
                  'transition-colors duration-mh-fast ease-mh',
                  priority === p
                    ? 'border-sage-400 bg-sage-50 text-ink-700 font-medium'
                    : 'border-bone-200 text-ink-400 hover:text-mh-ink-primary hover:border-bone-300',
                )}
              >
                <span className={cn('w-1.5 h-1.5 rounded-full', PRIORITY_DOT[p])} />
                {PRIORITY_LABEL[p]}
              </button>
            ))}
          </div>
        </div>
        <Field label="Notas (opcional)">
          <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2}
            placeholder="Detalhes para quem vai executar"
            className="input resize-none" />
        </Field>
      </div>
    </Modal>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="cc-label">{label}</span>
      {children}
    </label>
  )
}
