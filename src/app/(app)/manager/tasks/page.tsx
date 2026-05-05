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
 */

import { useCallback, useMemo, useState } from 'react'
import {
  CheckCircle2, Circle, Clock, Plus, AlertTriangle, User, MapPin, Calendar,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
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

const STATUS_TONE: Record<Task['status'], string> = {
  pending:     'bg-bone-100 text-ink-600 border-bone-200',
  in_progress: 'bg-clay-50 text-clay-700 border-clay-200',
  done:        'bg-sage-50 text-sage-700 border-sage-200',
  blocked:     'bg-clay-100 text-clay-800 border-clay-300',
  skipped:     'bg-bone-100 text-ink-400 border-bone-200',
}

const STATUS_LABEL: Record<Task['status'], string> = {
  pending: 'Pendente', in_progress: 'Em andamento', done: 'Concluída',
  blocked: 'Bloqueada', skipped: 'Pulada',
}

const PRIORITY_DOT: Record<Task['priority'], string> = {
  urgent: 'bg-clay-500 animate-pulse',
  high:   'bg-clay-400',
  normal: 'bg-sage-500',
  low:    'bg-bone-300',
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

type Filter = 'today' | 'pending' | 'mine' | 'all'

export default function TasksPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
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

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('tasks.title', 'Tarefas')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-5 animate-fade-in">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[28px] md:text-[36px]">
              {tt('tasks.title', 'Tarefas')}
            </h1>
            <p className="text-sm text-ink-500 mt-1 tabular-nums">
              {counts.today} hoje · {counts.done} concluídas · {counts.pending} pendentes
            </p>
          </div>
          <button
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full tap-press"
          >
            <Plus size={14} strokeWidth={1.5} />
            {tt('tasks.new', 'Nova tarefa')}
          </button>
        </div>

        {/* Filter pills */}
        <div className="flex items-center gap-1 p-1 bg-bone-100 rounded-full w-max">
          {([
            { id: 'today' as const,   label: 'Hoje',     count: counts.today },
            { id: 'pending' as const, label: 'Pendentes', count: counts.pending },
            { id: 'mine' as const,    label: 'Minhas',   count: counts.mine },
            { id: 'all' as const,     label: 'Todas',    count: counts.all },
          ]).map(f => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-full transition-all',
                filter === f.id ? 'bg-white shadow-sm text-ink-700 font-medium' : 'text-ink-500 hover:text-ink-700',
              )}
            >
              {f.label}
              <span className={cn(
                'px-1.5 py-0.5 rounded-full text-[10px] tabular-nums',
                filter === f.id ? 'bg-sage-100 text-sage-700' : 'bg-bone-100 text-ink-500',
              )}>{f.count}</span>
            </button>
          ))}
        </div>

        {/* Lista */}
        {loading ? (
          <div className="card-luxury p-12 text-center text-sm text-ink-400">
            Carregando…
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury p-12 text-center">
            <CheckCircle2 size={28} strokeWidth={1.5} className="mx-auto text-sage-500 mb-3" />
            <p className="text-sm text-ink-700 font-medium">Nada pendente nesse filtro.</p>
          </div>
        ) : (
          <div className="card-luxury divide-y divide-bone-100">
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
  const { tt } = useTheme()
  const isOverdue = task.scheduled_for < ymd(new Date()) && task.status !== 'done'
  return (
    <div className={cn(
      'p-4 flex items-start gap-3',
      busy && 'opacity-50',
      task.status === 'done' && 'opacity-60',
    )}>
      <span className={cn('w-2 h-2 rounded-full mt-2 flex-shrink-0', PRIORITY_DOT[task.priority])} />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div className="flex-1 min-w-0">
            <p className={cn(
              'text-sm font-medium',
              task.status === 'done' ? 'text-ink-400 line-through' : 'text-ink-700',
            )}>
              {KIND_LABEL[task.kind] ?? task.kind}
              {task.room_id && <span className="text-ink-500 ml-1.5">· quarto {task.room_id.replace('rm-', '')}</span>}
            </p>
            <div className="flex items-center gap-3 text-[11px] text-ink-500 mt-1 flex-wrap">
              <span className="inline-flex items-center gap-1">
                <Calendar size={11} strokeWidth={1.5} />
                {new Date(task.scheduled_for + 'T12:00:00').toLocaleDateString(getBcpLocaleNow(), {
                  weekday: 'short', day: '2-digit', month: 'short',
                })}
              </span>
              {task.assigned_to_name && (
                <span className="inline-flex items-center gap-1">
                  <User size={11} strokeWidth={1.5} />
                  {task.assigned_to_name.split(' ')[0]}
                </span>
              )}
              {isOverdue && (
                <span className="inline-flex items-center gap-1 text-clay-700 font-medium">
                  <AlertTriangle size={11} strokeWidth={1.5} />
                  Atrasada
                </span>
              )}
            </div>
            {task.notes && (
              <p className="text-[11px] text-ink-400 italic mt-1">{task.notes}</p>
            )}
          </div>
          <span className={cn('text-[10px] px-2 py-0.5 rounded-full border', STATUS_TONE[task.status])}>
            {STATUS_LABEL[task.status]}
          </span>
        </div>
        {task.status !== 'done' && task.status !== 'skipped' && (
          <div className="flex items-center gap-2 mt-2.5">
            {task.status === 'pending' && (
              <button
                onClick={() => onSetStatus('in_progress')}
                disabled={busy}
                className="text-[11px] px-3 py-1.5 rounded-full bg-clay-50 text-clay-700 hover:bg-clay-100 disabled:opacity-50 transition-colors tap-press"
              >
                Iniciar
              </button>
            )}
            {task.status === 'in_progress' && (
              <button
                onClick={() => onSetStatus('done')}
                disabled={busy}
                className="text-[11px] px-3 py-1.5 rounded-full bg-sage-500 hover:bg-sage-600 text-white disabled:opacity-50 transition-colors tap-press inline-flex items-center gap-1"
              >
                <CheckCircle2 size={11} strokeWidth={1.5} />
                Concluir
              </button>
            )}
            <button
              onClick={() => onSetStatus('skipped')}
              disabled={busy}
              className="text-[11px] text-ink-400 hover:text-clay-700 disabled:opacity-50 transition-colors"
            >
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
          <button onClick={onClose} disabled={busy} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50"
          >
            {busy ? tt('common.saving', 'Salvando…') : tt('common.add', 'Adicionar')}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label="Tipo">
          <select value={kind} onChange={e => setKind(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200">
            {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quarto (opcional)">
            <input type="text" value={room} onChange={e => setRoom(e.target.value)}
              placeholder="Ex: rm-201"
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 font-mono" />
          </Field>
          <Field label="Data">
            <input type="date" value={date} onChange={e => setDate(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 font-mono" />
          </Field>
        </div>
        <Field label="Atribuir a (opcional)">
          <select value={assignedTo} onChange={e => setAssignedTo(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200">
            <option value="">— pegar quando alguém iniciar —</option>
            {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Prioridade">
          <div className="flex gap-2">
            {(['low', 'normal', 'high', 'urgent'] as const).map(p => (
              <button
                key={p}
                onClick={() => setPriority(p)}
                className={cn(
                  'flex-1 px-3 py-2 text-xs rounded-lg border transition-all',
                  priority === p ? 'border-ink-700 bg-ink-50' : 'border-bone-200 hover:border-bone-300',
                )}
              >
                <span className={cn('w-1.5 h-1.5 rounded-full inline-block mr-1', PRIORITY_DOT[p])} />
                {p === 'low' ? 'Baixa' : p === 'normal' ? 'Normal' : p === 'high' ? 'Alta' : 'Urgente'}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Notas (opcional)">
          <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2}
            placeholder="Detalhes específicos pra quem vai executar"
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 resize-none" />
        </Field>
      </div>
    </Modal>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-1.5 block">{label}</span>
      {children}
    </label>
  )
}
