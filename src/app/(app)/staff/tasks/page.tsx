'use client'

/**
 * /staff/tasks · checklists atribuídas a mim.
 *
 * Refatorado em 2026-05-04: era mock useData(). Agora real.
 */

import { useCallback, useState } from 'react'
import Link from 'next/link'
import {
  CheckCircle2, Clock, AlertCircle, ClipboardList, ChevronRight, MapPin,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Execution = {
  id: string
  template_id: string
  template_name?: string
  area: string | null
  status: 'pending' | 'in_progress' | 'completed' | 'overdue'
  due_date: string
  completion_percentage: number
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'Pendente', in_progress: 'Em andamento',
  completed: 'Concluído', overdue: 'Atrasada',
}

export default function StaffTasksPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
  const propertyId = currentProperty?.id

  const [tasks, setTasks] = useState<Execution[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!propertyId || !currentUser?.id) return
    setLoading(true)
    try {
      const { data } = await supabase
        .from('checklist_executions')
        .select(`*, checklist_templates(name)`)
        .eq('property_id', propertyId)
        .eq('assigned_to', currentUser.id)
        .neq('status', 'cancelled')
        .order('due_date', { ascending: true })
      const rows: Execution[] = (data ?? []).map((r: any) => ({
        ...r,
        template_name: r.checklist_templates?.name ?? r.template_id,
      }))
      setTasks(rows)
    } finally {
      setLoading(false)
    }
  }, [propertyId, currentUser?.id])

  usePageBootstrap(load, setLoading)

  const pending = tasks.filter(t => t.status !== 'completed')
  const completed = tasks.filter(t => t.status === 'completed').slice(0, 5)

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('staffDash.myTasks', 'Minhas tarefas')} />
      <div className="mx-auto max-w-2xl px-4 py-6 space-y-5 animate-fade-in">
        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[24px] md:text-[32px]">
            {tt('staffDash.myTasks', 'Minhas tarefas')}
          </h1>
          <p className="text-sm text-ink-500 mt-1 tabular-nums">
            {pending.length} {pending.length === 1 ? 'pendente' : 'pendentes'}
          </p>
        </div>

        {loading ? (
          <div className="card-luxury p-12 text-center text-sm text-ink-400">Carregando…</div>
        ) : tasks.length === 0 ? (
          <div className="card-luxury p-12 text-center">
            <CheckCircle2 size={28} strokeWidth={1.5} className="mx-auto text-sage-500 mb-3" />
            <p className="text-sm text-ink-700 font-medium">Nada agendado pra você.</p>
            <p className="text-xs text-ink-500 mt-1">Quando o gerente atribuir um checklist, aparece aqui.</p>
          </div>
        ) : (
          <>
            {pending.length > 0 && (
              <div className="card-luxury divide-y divide-bone-100 stagger-in">
                {pending.map(t => <TaskRow key={t.id} task={t} />)}
              </div>
            )}
            {completed.length > 0 && (
              <div>
                <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-2 mt-5">
                  Concluídas hoje
                </h2>
                <div className="card-luxury divide-y divide-bone-100">
                  {completed.map(t => <TaskRow key={t.id} task={t} />)}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function TaskRow({ task }: { task: Execution }) {
  const isOverdue = task.status === 'overdue' ||
    (new Date(task.due_date) < new Date() && task.status !== 'completed')
  const due = new Date(task.due_date)

  return (
    <Link
      href={`/staff/checklists/${task.id}`}
      className="p-4 flex items-start gap-3 hover:bg-bone-50/40 transition-colors group"
    >
      <span className={cn(
        'w-2 h-2 rounded-full mt-2 flex-shrink-0',
        task.status === 'completed' ? 'bg-sage-500' :
        isOverdue ? 'bg-clay-500 animate-pulse' :
        task.status === 'in_progress' ? 'bg-clay-400' : 'bg-sage-300',
      )} />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <p className={cn(
            'text-sm font-medium',
            task.status === 'completed' ? 'text-ink-400' : 'text-ink-700',
          )}>
            {task.template_name}
          </p>
          {task.completion_percentage > 0 && task.status !== 'completed' && (
            <span className="text-[11px] text-clay-700 tabular-nums font-medium">
              {task.completion_percentage}%
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 mt-1 text-[11px] text-ink-500 flex-wrap">
          <span className="inline-flex items-center gap-1">
            <Clock size={11} strokeWidth={1.5} />
            {due.toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
          </span>
          {task.area && (
            <span className="inline-flex items-center gap-1">
              <MapPin size={11} strokeWidth={1.5} />
              {task.area}
            </span>
          )}
          {isOverdue && (
            <span className="inline-flex items-center gap-1 text-clay-700 font-medium">
              <AlertCircle size={11} strokeWidth={1.5} />
              Atrasada
            </span>
          )}
        </div>
        {task.completion_percentage > 0 && task.status !== 'completed' && (
          <div className="h-1 bg-bone-100 rounded-full overflow-hidden mt-2">
            <div className="h-full bg-clay-400 transition-all" style={{ width: `${task.completion_percentage}%` }} />
          </div>
        )}
      </div>
      <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-ink-500 flex-shrink-0 mt-1" />
    </Link>
  )
}
