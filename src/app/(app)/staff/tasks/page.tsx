'use client'

/**
 * /staff/tasks · checklists atribuídas a mim.
 *
 * Refatorado em 2026-05-04: era mock useData(). Agora real.
 */

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { motion, useReducedMotion } from 'framer-motion'
import {
  Clock, AlertCircle, ClipboardList, ChevronRight, MapPin,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { useFx } from '@/components/fx/FxProvider'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { AnimatedCheck } from '../_components/AnimatedCheck'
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
    <div>
      <Header title={tt('staffDash.myTasks', 'Minhas tarefas')} />
      <div className="mx-auto max-w-2xl px-4 sm:px-6 py-6 md:py-10 space-y-7">
        <Reveal className="flex items-end justify-between gap-4">
          <div>
            <p className="kicker">{tt('staffDash.checklists', 'Checklists')}</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.02em] text-[32px] md:text-[40px] mt-2">
              {tt('staffDash.myTasks', 'Minhas tarefas')}
            </h1>
          </div>
          {!loading && tasks.length > 0 && (
            <div className="text-right shrink-0">
              <CountUp value={pending.length} className="font-display text-[40px] leading-none tracking-[-0.03em] text-ink-700 tabular-nums" />
              <p className="mono-label mt-1">{pending.length === 1 ? 'pendente' : 'pendentes'}</p>
            </div>
          )}
        </Reveal>

        {loading ? (
          <div className="space-y-3" aria-busy="true" aria-live="polite">
            <span className="sr-only">Carregando…</span>
            {[0, 1, 2].map((i) => (
              <div key={i} className="card-luxury p-5 flex items-center gap-4">
                <div className="w-12 h-12 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-2/3 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                  <div className="h-3 w-1/3 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                </div>
              </div>
            ))}
          </div>
        ) : tasks.length === 0 ? (
          <div className="card-luxury px-6 py-12 text-center">
            <span className="mx-auto w-14 h-14 rounded-full flex items-center justify-center text-sage-600 bg-sage-500/10 border border-sage-500/20">
              <ClipboardList size={24} strokeWidth={1.5} />
            </span>
            <p className="font-display text-[24px] text-ink-700 mt-5">Nada agendado pra você.</p>
            <p className="text-sm text-ink-400 mt-2">Quando o gerente atribuir um checklist, aparece aqui.</p>
          </div>
        ) : (
          <>
            {pending.length > 0 && (
              <section aria-labelledby="tasks-pending" className="space-y-3">
                <h2 id="tasks-pending" className="sr-only">Pendentes</h2>
                {pending.map(t => <TaskCard key={t.id} task={t} />)}
              </section>
            )}
            {completed.length > 0 && (
              <section aria-labelledby="tasks-done">
                <h2 id="tasks-done" className="kicker mb-3 px-1">Concluídas hoje</h2>
                <div className="card-luxury overflow-hidden divide-y divide-bone-100">
                  {completed.map(t => <TaskCard key={t.id} task={t} compact />)}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function TaskCard({ task, compact = false }: { task: Execution; compact?: boolean }) {
  const isOverdue = task.status === 'overdue' ||
    (new Date(task.due_date) < new Date() && task.status !== 'completed')
  const due = new Date(task.due_date)
  const done = task.status === 'completed'

  return (
    <Link
      href={`/staff/checklists/${task.id}`}
      className={cn(
        'group flex items-center gap-4 transition-colors duration-mh-fast ease-mh',
        compact
          ? 'px-4 py-3.5 min-h-[64px] hover:bg-white/40 dark:hover:bg-white/[0.04]'
          : 'card-luxury tap-press p-4 sm:p-5 min-h-[88px]',
      )}
    >
      {done ? (
        <AnimatedCheck checked size={compact ? 32 : 48} />
      ) : (
        <ProgressRing pct={task.completion_percentage} overdue={isOverdue} />
      )}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <p className={cn('font-medium leading-snug', compact ? 'text-sm' : 'text-[15px]', done ? 'text-ink-400' : 'text-ink-700')}>
            {task.template_name}
          </p>
          {task.status === 'in_progress' && !isOverdue && (
            <span className="cc-badge-passive !py-0.5">{STATUS_LABEL.in_progress}</span>
          )}
        </div>
        <div className="flex items-center gap-3 mt-1.5 text-xs text-ink-400 flex-wrap">
          <span className="inline-flex items-center gap-1">
            <Clock size={12} strokeWidth={1.5} />
            <span className="font-mono tabular-nums">
              {due.toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </span>
          </span>
          {task.area && (
            <span className="inline-flex items-center gap-1">
              <MapPin size={12} strokeWidth={1.5} />
              {task.area}
            </span>
          )}
          {isOverdue && (
            <span className="inline-flex items-center gap-1 text-status-alert font-medium">
              <AlertCircle size={12} strokeWidth={1.5} />
              {STATUS_LABEL.overdue}
            </span>
          )}
        </div>
      </div>
      <ChevronRight
        size={16}
        strokeWidth={1.5}
        className="text-ink-300 shrink-0 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-ink-500"
      />
    </Link>
  )
}

/** Anel de progresso do checklist — desenha até a porcentagem ao entrar. */
function ProgressRing({ pct, overdue }: { pct: number; overdue: boolean }) {
  const { mode } = useFx()
  const reduce = useReducedMotion()
  const rich = mode === 'full' && !reduce
  const value = Math.max(0, Math.min(100, pct)) / 100
  return (
    <span className="relative w-12 h-12 shrink-0 inline-flex items-center justify-center">
      <svg viewBox="0 0 48 48" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="24" cy="24" r="20" fill="none" strokeWidth="3.5" className="stroke-ink-700/10 dark:stroke-white/10" />
        <motion.circle
          cx="24"
          cy="24"
          r="20"
          fill="none"
          strokeWidth="3.5"
          strokeLinecap="round"
          className={overdue ? 'stroke-alert-soft' : 'stroke-sage-500'}
          initial={rich ? { pathLength: 0 } : false}
          animate={{ pathLength: value, opacity: value > 0 ? 1 : 0 }}
          transition={rich ? { duration: 0.9, ease: [0.2, 0.8, 0.2, 1], delay: 0.15 } : { duration: 0 }}
        />
      </svg>
      <span className="relative font-mono text-[11px] tabular-nums text-ink-600">
        {Math.round(value * 100)}
        <span className="text-ink-400">%</span>
      </span>
    </span>
  )
}
