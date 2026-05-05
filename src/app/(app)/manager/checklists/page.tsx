'use client'

/**
 * /manager/checklists · execução de checklists.
 *
 * Refatorado em 2026-05-04: era mock useData(). Agora real:
 *   - SELECT checklist_executions (lista de instâncias) + JOIN templates
 *   - INSERT pra criar nova execução (template + assignTo + dueDate)
 *
 * Filtros: pendente / hoje / atrasados / concluídos.
 */

import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  CheckCircle2, Clock, AlertTriangle, Plus, ClipboardList, ChevronRight, User, MapPin,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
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

const STATUS_TONE: Record<Execution['status'], string> = {
  pending:     'bg-bone-100 text-ink-600 border-bone-200',
  in_progress: 'bg-clay-50 text-clay-700 border-clay-200',
  completed:   'bg-sage-50 text-sage-700 border-sage-200',
  overdue:     'bg-clay-100 text-clay-800 border-clay-300',
  cancelled:   'bg-bone-100 text-ink-400 border-bone-200',
}

const STATUS_LABEL: Record<Execution['status'], string> = {
  pending: 'Pendente', in_progress: 'Em andamento', completed: 'Concluído',
  overdue: 'Atrasado', cancelled: 'Cancelado',
}

type Filter = 'all' | 'today' | 'pending' | 'overdue' | 'completed'

export default function ChecklistsPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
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

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('checklists.title', 'Checklists')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-5 animate-fade-in">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[28px] md:text-[36px]">
              {tt('checklists.title', 'Checklists')}
            </h1>
            <p className="text-sm text-ink-500 mt-1 tabular-nums">
              {counts.today} hoje · {counts.completed} concluídos{counts.overdue > 0 && ` · ${counts.overdue} atrasados`}
            </p>
          </div>
          <button
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full tap-press"
          >
            <Plus size={14} strokeWidth={1.5} />
            {tt('checklists.assign', 'Atribuir checklist')}
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 bg-bone-100 rounded-full w-max overflow-x-auto">
          {([
            { id: 'today' as Filter,     label: 'Hoje',       count: counts.today },
            { id: 'pending' as Filter,   label: 'Pendentes',  count: counts.pending },
            { id: 'overdue' as Filter,   label: 'Atrasados',  count: counts.overdue, alert: true },
            { id: 'completed' as Filter, label: 'Concluídos', count: counts.completed },
            { id: 'all' as Filter,       label: 'Todos',      count: counts.all },
          ]).map(f => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-full transition-all whitespace-nowrap',
                filter === f.id ? 'bg-white shadow-sm text-ink-700 font-medium' : 'text-ink-500 hover:text-ink-700',
              )}
            >
              {f.label}
              {f.count > 0 && (
                <span className={cn(
                  'px-1.5 py-0.5 rounded-full text-[10px] tabular-nums',
                  f.alert ? 'bg-clay-100 text-clay-700' :
                  filter === f.id ? 'bg-sage-100 text-sage-700' : 'bg-bone-100 text-ink-500',
                )}>{f.count}</span>
              )}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="card-luxury p-12 text-center text-sm text-ink-400">Carregando…</div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury p-12 text-center">
            <ClipboardList size={28} strokeWidth={1.5} className="mx-auto text-ink-300 mb-3" />
            <p className="text-sm text-ink-700 font-medium">Nenhum checklist nesse filtro.</p>
          </div>
        ) : (
          <div className="card-luxury divide-y divide-bone-100 stagger-in">
            {filtered.map(e => (
              <Link
                key={e.id}
                href={`/manager/checklists/${e.id}`}
                className="p-4 flex items-start gap-3 hover:bg-bone-50/40 transition-colors group"
              >
                <ClipboardList size={14} strokeWidth={1.5} className="text-ink-400 flex-shrink-0 mt-1" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <p className="text-sm text-ink-700 font-medium">{e.template_name}</p>
                    <span className={cn(
                      'text-[10px] px-2 py-0.5 rounded-full border whitespace-nowrap',
                      STATUS_TONE[e.status],
                    )}>
                      {STATUS_LABEL[e.status]}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-ink-500 mt-1 flex-wrap">
                    <span className="inline-flex items-center gap-1">
                      <Clock size={11} strokeWidth={1.5} />
                      {new Date(e.due_date).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {e.area && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={11} strokeWidth={1.5} />
                        {e.area}
                      </span>
                    )}
                    {e.assigned_to_name && (
                      <span className="inline-flex items-center gap-1">
                        <User size={11} strokeWidth={1.5} />
                        {e.assigned_to_name.split(' ')[0]}
                      </span>
                    )}
                  </div>
                  {e.status === 'in_progress' && e.completion_percentage > 0 && (
                    <div className="flex items-center gap-2 mt-2">
                      <div className="flex-1 h-1 bg-bone-100 rounded-full overflow-hidden">
                        <div className="h-full bg-clay-400 transition-all" style={{ width: `${e.completion_percentage}%` }} />
                      </div>
                      <span className="text-[10px] text-clay-600 tabular-nums">{e.completion_percentage}%</span>
                    </div>
                  )}
                </div>
                <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-500 flex-shrink-0 mt-1" />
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
          <button onClick={onClose} disabled={busy} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !templateId || !assignTo}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50"
          >
            {busy ? tt('common.saving', 'Salvando…') : tt('common.assign', 'Atribuir')}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label="Template">
          <select value={templateId} onChange={e => setTemplateId(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200">
            <option value="">— escolher —</option>
            {templates.map(t => (
              <option key={t.id} value={t.id}>{t.name}{t.area ? ` · ${t.area}` : ''}</option>
            ))}
          </select>
        </Field>
        <Field label="Responsável">
          <select value={assignTo} onChange={e => setAssignTo(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200">
            <option value="">— escolher —</option>
            {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Prazo">
          <input type="datetime-local" value={date} onChange={e => setDate(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 font-mono" />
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
