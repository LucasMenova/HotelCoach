'use client'

/**
 * /owner/readiness — prontidão do hotel hoje, com dados reais.
 *
 * Antes: tarefas fixas com nomes fictícios e áreas residenciais (piscina
 * da casa, Range Rover, "suíte master"). Agora a RPC owner_readiness
 * monta as áreas a partir de quartos/governança, chegadas do dia,
 * chamados e preventivas, estoque e checklists — com responsável real.
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import {
  Home, Bed, Wrench, Package, ClipboardList, Clock, AlertCircle, ArrowLeft, CheckCircle2, Circle, ChevronRight,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { SemaphoreDot } from '@/components/shared/StatusBadge'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'

type TaskStatus = 'completed' | 'in_progress' | 'pending' | 'overdue'
type AreaTask = {
  id: string
  name: string
  status: TaskStatus
  assignee: string | null
  due_time?: string | null
  completion?: number | null
  href?: string | null
}
type Area = {
  id: string
  name: string
  icon: 'bed' | 'home' | 'wrench' | 'package' | 'clipboard'
  status: 'green' | 'yellow' | 'red'
  summary: string
  href: string
  tasks: AreaTask[]
}

const ICONS: Record<Area['icon'], React.ReactNode> = {
  bed: <Bed size={18} strokeWidth={1.5} />,
  home: <Home size={18} strokeWidth={1.5} />,
  wrench: <Wrench size={18} strokeWidth={1.5} />,
  package: <Package size={18} strokeWidth={1.5} />,
  clipboard: <ClipboardList size={18} strokeWidth={1.5} />,
}

const STATUS_COLORS: Record<Area['status'], { surface: string; text: string }> = {
  green: { surface: 'semaphore-green', text: 'text-status-ready-text' },
  yellow: { surface: 'semaphore-yellow', text: 'text-status-attention-text' },
  red: { surface: 'semaphore-red', text: 'text-status-alert-text' },
}

function TaskIcon({ status }: { status: TaskStatus }) {
  if (status === 'completed') return <CheckCircle2 size={16} strokeWidth={1.5} className="text-sage-500" />
  if (status === 'in_progress') return <Clock size={16} strokeWidth={1.5} className="text-status-progress-dot" />
  if (status === 'overdue') return <AlertCircle size={16} strokeWidth={1.5} className="text-status-alert-dot" />
  return <Circle size={16} strokeWidth={1.5} className="text-ink-300" />
}

export default function ReadinessPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const [loading, setLoading] = useState(true)
  const [areas, setAreas] = useState<Area[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('owner_readiness', { p_property_id: propertyId })
      const r = data as { ok: boolean; areas?: Area[] } | null
      if (!error && r?.ok) setAreas(r.areas ?? [])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const statusLabel = (s: Area['status']) =>
    s === 'green' ? t('readiness.ready') : s === 'yellow' ? t('readiness.attention') : t('readiness.actionNeeded')
  const taskLabel = (s: TaskStatus) => ({
    completed: t('checklists.completed'),
    in_progress: t('checklists.inProgress'),
    pending: t('checklists.pending'),
    overdue: t('checklists.overdue'),
  }[s] ?? s)

  const selected = areas.find(a => a.id === selectedId) ?? null
  const green = areas.filter(a => a.status === 'green').length
  const total = areas.length
  const pct = total > 0 ? (green / total) * 100 : 0
  const allReady = total > 0 && green === total

  return (
    <div>
      <Header title={t('readiness.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        {!selected && (
          <Reveal key="overview" className="space-y-8">
            <header>
              <p className="kicker mb-3">{t('readiness.overallReadiness')}</p>
              <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[28px] md:text-[34px] lg:text-mh-display-l">
                {t('readiness.title')}
              </h1>
              <p className="text-sm text-ink-400 mt-2">
                <span className="font-mono tabular-nums">{green}/{total}</span> {t('readiness.areasReady')}
                {green < total && ` · ${total - green} ${t('readiness.withAttention')}`}
              </p>
            </header>

            {loading && areas.length === 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" aria-busy="true">
                {[0, 1, 2, 3, 4].map(i => <div key={i} className="h-40 rounded-[14px] skeleton-shimmer" />)}
              </div>
            ) : total === 0 ? (
              <div className="card-luxury">
                <EmptyState title={t('readiness.title')} meta={t('owner.houseMonitored')} />
              </div>
            ) : (
              <>
                <div className={cn(allReady ? 'cc-card-agora' : 'card-luxury', 'p-6')}>
                  <div className="flex items-end justify-between gap-4 mb-4">
                    <div>
                      <p className="mono-label">{t('readiness.overallReadiness')}</p>
                      <p className="font-display text-[40px] leading-none tracking-[-0.025em] text-ink-700 mt-2 tabular-nums">
                        <CountUp value={pct} format={(n) => `${Math.round(n)}%`} />
                      </p>
                    </div>
                    <span className={cn('text-[11.5px] font-medium px-2.5 py-1 rounded-full border',
                      allReady ? 'bg-status-ready-soft text-status-ready-text border-status-ready-border'
                        : 'bg-status-attention-soft text-status-attention-text border-status-attention-border')}>
                      {allReady ? t('readiness.ready') : `${total - green} ${t('readiness.withAttention')}`}
                    </span>
                  </div>
                  <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
                    <div className={cn('h-full rounded-full transition-[width] duration-mh-slow ease-mh', allReady ? 'bg-sage-500' : 'bg-clay-400')}
                      style={{ width: `${pct}%` }} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {areas.map(area => {
                    const colors = STATUS_COLORS[area.status]
                    const done = area.tasks.filter(x => x.status === 'completed').length
                    const late = area.tasks.filter(x => x.status === 'overdue').length
                    return (
                      <button key={area.id} type="button" onClick={() => setSelectedId(area.id)}
                        className={cn('group card-luxury border p-5 text-left', colors.surface)}>
                        <div className="flex items-start justify-between mb-4">
                          <span className={cn('inline-flex h-9 w-9 items-center justify-center rounded-full bg-bone-100', colors.text)}>
                            {ICONS[area.icon] ?? <Home size={18} strokeWidth={1.5} />}
                          </span>
                          <span className="flex items-center gap-2">
                            <SemaphoreDot status={area.status} size="sm" />
                            <span className={cn('text-xs font-medium', colors.text)}>{statusLabel(area.status)}</span>
                          </span>
                        </div>
                        <h3 className="font-display text-[18px] leading-snug text-ink-700">{area.name}</h3>
                        <p className="text-xs text-ink-500 mt-1 leading-relaxed">{area.summary}</p>
                        <div className="mt-4 flex items-center gap-3 text-[11px] text-ink-400">
                          <span className="flex items-center gap-1 font-mono tabular-nums">
                            <CheckCircle2 size={11} strokeWidth={1.5} /> {done}/{area.tasks.length} {t('readiness.tasks')}
                          </span>
                          {late > 0 && (
                            <span className="flex items-center gap-1 text-status-alert">
                              <AlertCircle size={11} strokeWidth={1.5} /> {late} {late > 1 ? t('readiness.overdueMultiple') : t('readiness.overdue')}
                            </span>
                          )}
                          <ChevronRight size={13} strokeWidth={1.5} className="ml-auto text-ink-300 transition duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-ink-500" />
                        </div>
                      </button>
                    )
                  })}
                </div>
              </>
            )}
          </Reveal>
        )}

        {selected && (
          <Reveal key={`area-${selected.id}`}>
            <button type="button" onClick={() => setSelectedId(null)} className="group cc-btn-ghost !px-3 !py-1.5 mb-4 -ml-1">
              <ArrowLeft size={16} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
              {t('back')}
            </button>

            <div className={cn('card-luxury border p-6 mb-6', STATUS_COLORS[selected.status].surface)}>
              <div className="flex items-center gap-4 mb-3">
                <span className={cn('inline-flex h-12 w-12 items-center justify-center rounded-full bg-bone-100', STATUS_COLORS[selected.status].text)}>
                  {ICONS[selected.icon]}
                </span>
                <div className="min-w-0">
                  <p className="kicker mb-1">{t('readiness.title')}</p>
                  <h2 className="font-display text-[28px] leading-tight tracking-[-0.02em] text-ink-700">{selected.name}</h2>
                  <div className="flex items-center gap-2 mt-1">
                    <SemaphoreDot status={selected.status} size="sm" />
                    <span className={cn('text-xs font-medium', STATUS_COLORS[selected.status].text)}>{statusLabel(selected.status)}</span>
                  </div>
                </div>
                <Link href={selected.href} className="ml-auto cc-btn-secondary !text-xs">
                  {t('readiness.linkedTasks')} <ChevronRight size={12} strokeWidth={1.5} />
                </Link>
              </div>
              <p className="text-sm text-ink-600 leading-relaxed">{selected.summary}</p>
            </div>

            <h3 className="kicker mb-3">{t('readiness.linkedTasks')}</h3>
            {selected.tasks.length === 0 ? (
              <div className="card-luxury"><EmptyState title="Nada requer você." meta={selected.name.toLowerCase()} /></div>
            ) : (
              <div className="space-y-2">
                {selected.tasks.map(task => {
                  const body = (
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5 flex-shrink-0"><TaskIcon status={task.status} /></span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <p className={cn('text-sm font-medium', task.status === 'completed' ? 'text-ink-400 line-through decoration-ink-300' : 'text-ink-700')}>
                            {task.name}
                          </p>
                          <span className={cn('text-[10.5px] font-medium px-2 py-0.5 rounded-full flex-shrink-0 border',
                            task.status === 'completed' ? 'bg-status-ready-soft text-status-ready-text border-status-ready-border'
                              : task.status === 'in_progress' ? 'bg-status-progress-soft text-status-progress-text border-status-progress-border'
                              : task.status === 'overdue' ? 'bg-status-alert-soft text-status-alert-text border-status-alert-border'
                              : 'bg-bone-100 text-ink-400 border-bone-200')}>
                            {taskLabel(task.status)}
                          </span>
                        </div>
                        <p className="text-xs text-ink-400 mt-1">
                          {task.assignee ?? '—'}
                          {task.due_time && <span className="font-mono text-[11px]"> · {task.due_time}</span>}
                        </p>
                        {task.completion != null && task.status === 'in_progress' && (
                          <div className="mt-2.5 flex items-center gap-2">
                            <div className="flex-1 h-1.5 bg-bone-100 rounded-full overflow-hidden">
                              <div className="h-full bg-sage-500 rounded-full" style={{ width: `${task.completion}%` }} />
                            </div>
                            <span className="font-mono text-[10.5px] text-ink-400 tabular-nums">{task.completion}%</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                  return task.href ? (
                    <Link key={task.id} href={task.href} className="block card-luxury p-4 transition-colors duration-mh-fast ease-mh hover:bg-sage-500/5">{body}</Link>
                  ) : (
                    <div key={task.id} className="card-luxury p-4">{body}</div>
                  )
                })}
              </div>
            )}

            {selected.status !== 'green' && (
              <div className="mt-5 p-4 bg-status-attention-soft rounded-[14px] border border-status-attention-border">
                <div className="flex items-start gap-2.5">
                  <AlertCircle size={16} strokeWidth={1.5} className="text-status-attention-text mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-xs font-medium text-status-attention-text">{t('readiness.notReady')}</p>
                    <p className="text-xs text-status-attention-text mt-0.5 leading-relaxed opacity-90">
                      {selected.status === 'yellow' ? t('readiness.yellowMsg') : t('readiness.redMsg')}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </Reveal>
        )}
      </div>
    </div>
  )
}
