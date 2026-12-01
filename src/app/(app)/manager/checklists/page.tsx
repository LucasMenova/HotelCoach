'use client'

/**
 * /manager/checklists · execução de checklists.
 *
 * Refatorado em 2026-05-04: era mock useData(). Agora real:
 *   - SELECT checklist_executions (lista de instâncias) + JOIN templates
 *   - INSERT pra criar nova execução (template + assignTo + dueDate)
 *
 * Filtros: pendente / hoje / atrasados / concluídos.
 *
 * Visual: Design System v3 "Liquid Glass" — pílulas de filtro em vidro
 * com indicador deslizante (layoutId), progresso ember → verdigris.
 */

import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import { motion, useReducedMotion } from 'framer-motion'
import {
  Clock, Plus, ClipboardList, ChevronRight, User, MapPin,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Execution = {
  id: string
  template_id: string
  template_name?: string
  area: string | null
  assigned_to: string | null
  assigned_to_name: string | null
  status: 'pending' | 'in_progress' | 'completed' | 'overdue' | 'cancelled'
  due_date: string
  completed_at: string | null
  completion_percentage: number
  created_at: string
}

type Template = { id: string; name: string; area: string | null; estimated_duration_minutes: number | null }
type StaffOption = { id: string; name: string; staff_role: string | null }

const CHIP = 'inline-flex items-center gap-1.5 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap'

const STATUS_TONE: Record<Execution['status'], string> = {
  pending:     'bg-bone-100 text-ink-500 border-bone-200',
  in_progress: 'bg-clay-50 text-clay-600 border-clay-200',
  completed:   'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  overdue:     'bg-status-alert-soft text-status-alert-text border-status-alert-border',
  cancelled:   'bg-bone-100 text-ink-400 border-bone-200',
}

const STATUS_DOT: Record<Execution['status'], string> = {
  pending:     'bg-ink-200',
  in_progress: 'bg-clay-400',
  completed:   'bg-sage-500',
  overdue:     'bg-alert-soft',
  cancelled:   'bg-ink-200',
}

const STATUS_LABEL: Record<Execution['status'], string> = {
  pending: 'Pendente', in_progress: 'Em andamento', completed: 'Concluído',
  overdue: 'Atrasado', cancelled: 'Cancelado',
}

const EASE = [0.2, 0.8, 0.2, 1] as const

type Filter = 'all' | 'today' | 'pending' | 'overdue' | 'completed'

export default function ChecklistsPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion
  const propertyId = currentProperty?.id

  const [executions, setExecutions] = useState<Execution[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [staff, setStaff] = useState<StaffOption[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('today')
  const [showAdd, setShowAdd] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [eRes, tRes, sRes] = await Promise.all([
        supabase
          .from('checklist_executions')
          .select(`
            *,
            checklist_templates(name)
          `)
          .eq('property_id', propertyId)
          .order('due_date', { ascending: false })
          .limit(100),
        supabase
          .from('checklist_templates')
          .select('id, name, area, estimated_duration_minutes')
          .eq('property_id', propertyId)
          .order('name'),
        supabase
          .from('profiles')
          .select('id, name, staff_role')
          .eq('property_id', propertyId)
          .eq('active', true)
          .neq('role', 'guest')
          .order('name'),
      ])
      if (eRes.data) {
        const rows: Execution[] = (eRes.data as any[]).map(r => ({
          ...r,
          template_name: r.checklist_templates?.name ?? r.template_id,
        }))
        setExecutions(rows)
      }
      if (tRes.data) setTemplates(tRes.data as Template[])
      if (sRes.data) setStaff(sRes.data as StaffOption[])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const today = new Date().toISOString().slice(0, 10)
  const filtered = useMemo(() => {
    return executions.filter(e => {
      if (filter === 'today') return e.due_date.slice(0, 10) === today
      if (filter === 'pending') return e.status === 'pending' || e.status === 'in_progress'
      if (filter === 'overdue') return e.status === 'overdue'
      if (filter === 'completed') return e.status === 'completed'
      return true
    })
  }, [executions, filter, today])

  const counts = {
    today: executions.filter(e => e.due_date.slice(0, 10) === today).length,
    pending: executions.filter(e => e.status === 'pending' || e.status === 'in_progress').length,
    overdue: executions.filter(e => e.status === 'overdue').length,
    completed: executions.filter(e => e.status === 'completed').length,
    all: executions.length,
  }

  // Resumo visual do dia (derivado do que já está carregado)
  const todayDone = executions.filter(e => e.due_date.slice(0, 10) === today && e.status === 'completed').length
  const todayPct = counts.today > 0 ? Math.round((todayDone / counts.today) * 100) : 0

  const filters: Array<{ id: Filter; label: string; count: number; alert?: boolean }> = [
    { id: 'today',     label: 'Hoje',       count: counts.today },
    { id: 'pending',   label: 'Pendentes',  count: counts.pending },
    { id: 'overdue',   label: 'Atrasados',  count: counts.overdue, alert: true },
    { id: 'completed', label: 'Concluídos', count: counts.completed },
    { id: 'all',       label: 'Todos',      count: counts.all },
  ]

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('checklists.title', 'Checklists')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <p className="kicker mb-2">Operação · Rotinas</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
              {tt('checklists.title', 'Checklists')}
            </h1>
            <p className="mono-label mt-2.5 tabular-nums">
              {counts.today} hoje · {counts.completed} concluídos{counts.overdue > 0 && ` · ${counts.overdue} atrasados`}
            </p>
          </div>
          <button onClick={() => setShowAdd(true)} className="cc-btn-primary">
            <Plus size={15} strokeWidth={1.5} />
            {tt('checklists.assign', 'Atribuir checklist')}
          </button>
        </Reveal>

        {/* Progresso do dia */}
        {counts.today > 0 && (
          <div className="glass px-5 py-4">
            <div className="flex items-end justify-between gap-3 flex-wrap mb-3">
              <div>
                <p className="kicker mb-1">Hoje</p>
                <p className="flex items-baseline gap-2">
                  <CountUp value={todayDone} className="font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
                  <span className="text-sm text-ink-400">de {counts.today} concluídos</span>
                </p>
              </div>
              <span className="mono-label tabular-nums">{todayPct}%</span>
            </div>
            <ProgressBar pct={todayPct} lite={lite} size="md" />
          </div>
        )}

        {/* Filtros */}
        <div role="tablist" aria-label="Filtrar checklists"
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
                    layoutId="checklists-filter-pill"
                    aria-hidden
                    className="absolute inset-0 rounded-full mh-nav-pill"
                    transition={lite ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
                  />
                )}
                <span className="relative">{f.label}</span>
                {f.count > 0 && (
                  <span className={cn(
                    'relative font-mono text-[10px] tabular-nums px-1.5 py-px rounded-full',
                    f.alert ? 'bg-status-alert-soft text-status-alert-text' :
                    active ? 'bg-sage-100 text-sage-700' : 'text-ink-300',
                  )}>{f.count}</span>
                )}
              </button>
            )
          })}
        </div>

        {loading && executions.length === 0 ? (
          <div className="card-luxury p-4 space-y-2" aria-busy="true">
            {[0, 1, 2, 3, 4].map(i => (
              <div key={i} className="h-[68px] rounded-[14px] bg-bone-100 skeleton-shimmer" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<ClipboardList size={28} strokeWidth={1.5} />}
              title={filter === 'overdue' ? 'Nada atrasado.' : 'Nenhum checklist aqui.'}
              description={filter === 'today' ? 'Atribua um checklist para começar o dia.' : undefined}
              meta={`${counts.all} no total`}
            />
          </div>
        ) : (
          <div className="card-luxury divide-y divide-bone-100 overflow-hidden stagger-in">
            {filtered.map(e => (
              <Link
                key={e.id}
                href={`/manager/checklists/${e.id}`}
                className="px-4 md:px-5 py-4 flex items-start gap-3.5 hover:bg-sage-500/[0.06] transition-colors duration-mh-fast ease-mh group"
              >
                <span className={cn(
                  'mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full border border-bone-200 text-ink-400',
                  'transition-colors duration-mh-base ease-mh group-hover:text-mh-brand group-hover:border-sage-200',
                )}>
                  <ClipboardList size={14} strokeWidth={1.5} />
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <p className="text-sm text-ink-700 font-medium">{e.template_name}</p>
                    <span className={cn(CHIP, STATUS_TONE[e.status])}>
                      <span className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOT[e.status])} />
                      {STATUS_LABEL[e.status]}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-ink-400 mt-1.5 flex-wrap">
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Clock size={12} strokeWidth={1.5} />
                      {new Date(e.due_date).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {e.area && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={12} strokeWidth={1.5} />
                        {e.area}
                      </span>
                    )}
                    {e.assigned_to_name && (
                      <span className="inline-flex items-center gap-1">
                        <User size={12} strokeWidth={1.5} />
                        {e.assigned_to_name.split(' ')[0]}
                      </span>
                    )}
                  </div>
                  {e.status === 'in_progress' && e.completion_percentage > 0 && (
                    <div className="flex items-center gap-2.5 mt-2.5 max-w-sm">
                      <ProgressBar pct={e.completion_percentage} lite={lite} />
                      <span className="font-mono text-[10px] text-clay-600 tabular-nums">{e.completion_percentage}%</span>
                    </div>
                  )}
                </div>
                <ChevronRight
                  size={16}
                  strokeWidth={1.5}
                  className="text-ink-300 group-hover:text-mh-ink-secondary group-hover:translate-x-0.5 transition-transform duration-mh-base ease-mh flex-shrink-0 mt-2"
                />
              </Link>
            ))}
          </div>
        )}

        <NewChecklistModal
          open={showAdd}
          onClose={() => setShowAdd(false)}
          onAdded={async () => { setShowAdd(false); await load() }}
          templates={templates}
          staff={staff}
          propertyId={propertyId}
        />
      </div>
    </div>
  )
}

function ProgressBar({ pct, lite, size = 'sm' }: { pct: number; lite: boolean; size?: 'sm' | 'md' }) {
  const clamped = Math.min(100, Math.max(0, pct))
  return (
    <div className={cn('w-full overflow-hidden rounded-full bg-bone-200', size === 'md' ? 'h-2' : 'h-1')}>
      <motion.div
        className={cn('h-full rounded-full', clamped >= 100 ? 'bg-sage-500' : 'bg-gradient-to-r from-clay-400 to-clay-300')}
        initial={lite ? false : { width: 0 }}
        animate={{ width: `${clamped}%` }}
        transition={{ duration: lite ? 0 : 0.8, ease: EASE }}
      />
    </div>
  )
}

function NewChecklistModal({
  open, onClose, onAdded, templates, staff, propertyId,
}: {
  open: boolean
  onClose: () => void
  onAdded: () => void
  templates: Template[]
  staff: StaffOption[]
  propertyId: string | undefined
}) {
  const { tt } = useTheme()
  const [templateId, setTemplateId] = useState('')
  const [assignTo, setAssignTo] = useState('')
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 16))
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!templateId || !assignTo || !propertyId) {
      toast.error(tt('checklists.fillRequired', 'Selecione template e responsável'))
      return
    }
    const tpl = templates.find(t => t.id === templateId)
    const member = staff.find(s => s.id === assignTo)
    if (!tpl || !member) return
    setBusy(true)
    const id = `cle-${Date.now()}`
    const { error } = await supabase.from('checklist_executions').insert({
      id,
      template_id: templateId,
      property_id: propertyId,
      assigned_to: member.id,
      assigned_to_name: member.name,
      status: 'pending',
      due_date: new Date(date).toISOString(),
      area: tpl.area,
      completion_percentage: 0,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('checklists.assigned', `Atribuído a ${member.name.split(' ')[0]}`))
    setTemplateId(''); setAssignTo('')
    onAdded()
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={tt('checklists.assign', 'Atribuir checklist')}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="cc-btn-ghost">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !templateId || !assignTo}
            className="cc-btn-primary"
          >
            {busy ? tt('common.saving', 'Salvando…') : tt('common.assign', 'Atribuir')}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Template">
          <select value={templateId} onChange={e => setTemplateId(e.target.value)} className="input">
            <option value="">Escolher</option>
            {templates.map(t => (
              <option key={t.id} value={t.id}>{t.name}{t.area ? ` · ${t.area}` : ''}</option>
            ))}
          </select>
        </Field>
        <Field label="Responsável">
          <select value={assignTo} onChange={e => setAssignTo(e.target.value)} className="input">
            <option value="">Escolher</option>
            {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Prazo">
          <input type="datetime-local" value={date} onChange={e => setDate(e.target.value)}
            className="input font-mono" />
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
