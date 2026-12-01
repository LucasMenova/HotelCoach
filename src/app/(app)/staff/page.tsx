'use client'

/**
 * Dashboard do funcionário (camareira, garçom, recepção, etc).
 *
 * Foco: tarefas do dia, tickets atribuídos, próximos turnos.
 * Diferente do /manager (visão geral) e /owner (estratégico).
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  Wrench, ChevronRight, CalendarClock, ListChecks, MapPin, MessageCircle, UserRound, Play, ArrowUpRight, Clock,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { useFx } from '@/components/fx/FxProvider'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { AnimatedCheck } from './_components/AnimatedCheck'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type HKTask = {
  id: string; room_id: string; kind: string; status: string;
  priority: string; scheduled_for: string; notes: string | null;
}
type Ticket = {
  id: string; title: string; priority: string; status: string;
  area: string | null; created_at: string;
}
type Shift = {
  id: string; start_time: string; end_time: string; role: string | null;
  status: string;
}

const PRIORITY_DOT: Record<string, string> = {
  urgent: 'bg-clay-500 animate-pulse-gentle',
  high: 'bg-clay-400',
  low: 'bg-bone-300',
}

function priorityLabel(p: string, tt: (k: string, fallback: string) => string): string {
  switch (p) {
    case 'urgent': return tt('priority.urgent', 'Urgente')
    case 'high':   return tt('priority.high', 'Alta')
    case 'low':    return tt('priority.low', 'Baixa')
    default:       return tt('priority.normal', 'Normal')
  }
}

function hkKindLabel(kind: string, tt: (k: string, fallback: string) => string): string {
  switch (kind) {
    case 'stayover':    return tt('hk.stayover', 'Limpeza diária')
    case 'departure':   return tt('hk.departure', 'Turn-over (pós checkout)')
    case 'turn_down':   return tt('hk.turnDown', 'Arrumação noturna')
    case 'deep_clean':  return tt('hk.deepClean', 'Limpeza profunda')
    case 'inspection':  return tt('hk.inspection', 'Vistoria')
    case 'maintenance': return tt('hk.maintenance', 'Manutenção')
    default:            return kind
  }
}

export default function StaffDashboard() {
  const { currentUser } = useAuth()
  const { currentProperty } = useProperty()
  const { tt } = useTheme()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [tasks, setTasks] = useState<HKTask[]>([])
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [shifts, setShifts] = useState<Shift[]>([])

  const load = useCallback(async () => {
    if (!propertyId || !currentUser?.id) return
    setLoading(true)
    try {
      const [hkRes, tkRes, shRes] = await Promise.all([
        supabase.from('housekeeping_tasks')
          .select('*').eq('property_id', propertyId)
          .or(`assigned_to.eq.${currentUser.id},assigned_to.is.null`)
          .in('status', ['pending', 'in_progress'])
          .order('priority', { ascending: false }),
        supabase.from('maintenance_tickets')
          .select('id, title, priority, status, area, created_at')
          .eq('property_id', propertyId)
          .or(`assigned_to.eq.${currentUser.id},assigned_to.is.null`)
          .not('status', 'in', '(completed,resolved,cancelled)')
          .order('priority', { ascending: false }).limit(10),
        supabase.from('staff_shifts')
          .select('id, start_time, end_time, role, status')
          .eq('property_id', propertyId)
          .eq('staff_id', currentUser.id)
          .gte('start_time', new Date().toISOString())
          .order('start_time').limit(5),
      ])
      if (!hkRes.error) setTasks((hkRes.data ?? []) as HKTask[])
      if (!tkRes.error) setTickets((tkRes.data ?? []) as Ticket[])
      if (!shRes.error) setShifts((shRes.data ?? []) as Shift[])
    } finally {
      setLoading(false)
    }
  }, [propertyId, currentUser?.id])

  usePageBootstrap(load, setLoading)

  const h = new Date().getHours()
  const greeting = h < 12
    ? tt('greeting.morning', 'Bom dia')
    : h < 18
    ? tt('greeting.afternoon', 'Boa tarde')
    : tt('greeting.evening', 'Boa noite')
  const firstName = currentUser?.name?.split(' ')[0] || ''

  async function startTask(taskId: string) {
    await supabase.from('housekeeping_tasks').update({
      status: 'in_progress', started_at: new Date().toISOString(),
      assigned_to: currentUser?.id || null,
    }).eq('id', taskId)
    load()
  }

  async function doneTask(taskId: string) {
    await supabase.from('housekeeping_tasks').update({
      status: 'done', completed_at: new Date().toISOString(),
    }).eq('id', taskId)
    load()
  }

  const reduce = useReducedMotion()
  const { mode } = useFx()
  const rich = mode === 'full' && !reduce

  return (
    <div>
      <Header />
      <div className="px-4 sm:px-6 md:px-10 lg:px-16 py-6 md:py-10 max-w-[1080px] mx-auto space-y-8">
        <Reveal>
          <p className="mono-label">
            {new Date().toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[38px] md:text-mh-display-l mt-2">
            {greeting}{firstName ? `, ${firstName}` : ''}.
          </h1>
        </Reveal>

        {/* Resumo do dia — dois números, toque leva à lista */}
        <div className="grid grid-cols-2 gap-3">
          <StatTile
            href="#tarefas"
            icon={<ListChecks size={18} strokeWidth={1.5} />}
            value={tasks.length}
            label={tasks.length === 1 ? tt('staffDash.pendingTaskOne', 'tarefa pendente') : tt('staffDash.pendingTaskMany', 'tarefas pendentes')}
            loading={loading}
          />
          <StatTile
            href="/staff/tickets"
            icon={<Wrench size={18} strokeWidth={1.5} />}
            value={tickets.length}
            label={tickets.length === 1 ? tt('staffDash.openTicketOne', 'chamado aberto') : tt('staffDash.openTicketMany', 'chamados abertos')}
            loading={loading}
          />
        </div>

        {loading ? (
          <div className="space-y-3" aria-busy="true" aria-live="polite">
            <span className="sr-only">{tt('common.loading', 'Carregando…')}</span>
            {[0, 1, 2].map((i) => (
              <div key={i} className="card-luxury p-5 flex items-start gap-4">
                <div className="w-14 h-14 rounded-[16px] skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06] shrink-0" />
                <div className="flex-1 space-y-2.5 pt-1">
                  <div className="h-2.5 w-16 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                  <div className="h-4 w-2/3 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                  <div className="h-11 w-full rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06] mt-4" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
            {shifts[0] && (
              <section aria-labelledby="staff-next-shift">
                <h2 id="staff-next-shift" className="kicker mb-3 px-1">
                  {tt('staffDash.nextShift', 'Próximo turno')}
                </h2>
                <div className="card-luxury p-4 sm:p-5 flex items-center gap-4">
                  <span className="w-12 h-12 rounded-full flex items-center justify-center shrink-0 text-sage-600 bg-sage-500/10 border border-sage-500/20">
                    <CalendarClock size={20} strokeWidth={1.5} />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="font-display text-[19px] leading-tight text-ink-700 first-letter:uppercase">
                      {new Date(shifts[0].start_time).toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'short' })}
                    </div>
                    <div className="font-mono text-[13px] tabular-nums text-ink-500 mt-0.5">
                      {new Date(shifts[0].start_time).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}
                      {' → '}
                      {new Date(shifts[0].end_time).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}
                      {shifts[0].role && <span className="text-ink-400"> · {shifts[0].role}</span>}
                    </div>
                  </div>
                </div>
              </section>
            )}

            <section id="tarefas" aria-labelledby="staff-tasks" className="scroll-mt-24">
              <h2 id="staff-tasks" className="kicker mb-3 px-1 inline-flex items-center gap-2">
                <ListChecks size={13} strokeWidth={1.5} />
                {tt('staffDash.yourTasks', 'Suas tarefas')}
              </h2>
              {tasks.length === 0 ? (
                <div className="card-luxury px-6 py-10 text-center">
                  <AnimatedCheck checked size={48} className="mx-auto" />
                  <p className="font-display text-[24px] text-ink-700 mt-5">
                    {tt('staffDash.nothingPending', 'Nada pendente · bom trabalho.')}
                  </p>
                  <p className="mono-label mt-2">
                    {new Date().toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <AnimatePresence initial={false}>
                    {tasks.map(task => (
                      <motion.article
                        key={task.id}
                        layout={rich ? 'position' : false}
                        exit={rich ? { opacity: 0, scale: 0.96, transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] } } : undefined}
                        className={cn(task.status === 'in_progress' ? 'cc-card-agora' : 'card-luxury', 'p-4 sm:p-5')}
                      >
                        <div className="flex items-start gap-4">
                          <div className="w-14 h-14 rounded-[16px] flex flex-col items-center justify-center shrink-0 bg-white/50 dark:bg-white/[0.06] border border-white/70 dark:border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] dark:shadow-none">
                            <span className="mono-label !text-[9px] !tracking-[0.12em]">{tt('staffDash.room', 'Quarto')}</span>
                            <span className="font-display text-[22px] leading-none text-ink-700 tabular-nums mt-0.5">
                              {task.room_id.replace('rm-', '')}
                            </span>
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={cn('w-2 h-2 rounded-full shrink-0', PRIORITY_DOT[task.priority] ?? 'bg-sage-500')} />
                              <span className="mono-label">{priorityLabel(task.priority, tt)}</span>
                              {task.status === 'in_progress' && (
                                <span className="cc-badge-passive !py-0.5">{tt('staffDash.inProgress', 'Em andamento')}</span>
                              )}
                            </div>
                            <p className="text-[15px] font-medium text-ink-700 mt-1.5 leading-snug">{hkKindLabel(task.kind, tt)}</p>
                            {task.notes && <p className="text-xs text-ink-400 mt-1 leading-relaxed">{task.notes}</p>}
                          </div>
                        </div>
                        <div className="mt-4">
                          {task.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() => startTask(task.id)}
                              className="cc-btn-secondary w-full min-h-[50px] !text-[15px]"
                            >
                              <Play size={16} strokeWidth={1.5} />
                              {tt('staffDash.start', 'Iniciar')}
                            </button>
                          )}
                          {task.status === 'in_progress' && (
                            <CompleteButton
                              label={tt('staffDash.finish', 'Concluir')}
                              doneLabel={tt('staffDash.finished', 'Concluída')}
                              onComplete={() => doneTask(task.id)}
                            />
                          )}
                        </div>
                      </motion.article>
                    ))}
                  </AnimatePresence>
                </div>
              )}
            </section>

            {tickets.length > 0 && (
              <section aria-labelledby="staff-tickets">
                <h2 id="staff-tickets" className="kicker mb-3 px-1 inline-flex items-center gap-2">
                  <Wrench size={13} strokeWidth={1.5} />
                  {tt('staffDash.tickets', 'Chamados')}
                  <span className="font-mono text-ink-400">· {tickets.length}</span>
                </h2>
                <div className="card-luxury overflow-hidden divide-y divide-bone-100">
                  {tickets.map(t => (
                    <Link
                      key={t.id}
                      href={`/staff/tickets/${t.id}`}
                      className="group px-4 py-3.5 min-h-[60px] flex items-center gap-3 hover:bg-white/40 dark:hover:bg-white/[0.04] transition-colors duration-mh-fast ease-mh"
                    >
                      <span className={cn('w-2 h-2 rounded-full shrink-0', PRIORITY_DOT[t.priority] ?? 'bg-bone-300')} />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-ink-700 truncate">{t.title}</div>
                        {t.area && (
                          <div className="text-xs text-ink-400 inline-flex items-center gap-1 mt-0.5">
                            <MapPin size={11} strokeWidth={1.5} />{t.area}
                          </div>
                        )}
                      </div>
                      <ChevronRight size={16} strokeWidth={1.5} className="text-ink-300 shrink-0 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5 group-hover:text-ink-500" />
                    </Link>
                  ))}
                </div>
              </section>
            )}

            <nav aria-label={tt('staffDash.shortcuts', 'Atalhos')} className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <QuickLink href="/staff/time-clock" icon={<Clock size={20} strokeWidth={1.5} />} label={tt('staffDash.timeClock', 'Ponto')} />
              <QuickLink href="/staff/tasks" icon={<ListChecks size={20} strokeWidth={1.5} />} label={tt('staffDash.allTasks', 'Todas as tarefas')} />
              <QuickLink href="/staff/tickets" icon={<Wrench size={20} strokeWidth={1.5} />} label={tt('staffDash.maintenance', 'Manutenção')} />
              <QuickLink href="/staff/chat" icon={<MessageCircle size={20} strokeWidth={1.5} />} label={tt('nav.chat', 'Chat')} />
              <QuickLink href="/settings" icon={<UserRound size={20} strokeWidth={1.5} />} label={tt('staffDash.myProfile', 'Meu perfil')} />
            </nav>
          </>
        )}
      </div>
    </div>
  )
}

function StatTile({
  href, icon, value, label, loading,
}: { href: string; icon: React.ReactNode; value: number; label: string; loading: boolean }) {
  return (
    <Link
      href={href}
      className="card-luxury group p-4 sm:p-5 min-h-[112px] flex flex-col justify-between tap-press"
    >
      <span className="flex items-start justify-between gap-2">
        {loading ? (
          <span className="h-10 w-12 rounded-[10px] skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
        ) : (
          <CountUp value={value} className="font-display text-[44px] leading-none tracking-[-0.03em] text-ink-700 tabular-nums" />
        )}
        <span className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-ink-500 bg-white/50 dark:bg-white/[0.06] border border-white/70 dark:border-white/10 transition-colors duration-mh-fast group-hover:text-sage-600">
          {icon}
        </span>
      </span>
      <span className="text-[13px] text-ink-400 mt-3 leading-tight">{label}</span>
    </Link>
  )
}

function QuickLink({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    <Link
      href={href}
      className="card-luxury hover-lift tap-press group p-4 min-h-[104px] flex flex-col justify-between"
    >
      <span className="flex items-start justify-between">
        <span className="w-10 h-10 rounded-full flex items-center justify-center text-ink-500 bg-white/50 dark:bg-white/[0.06] border border-white/70 dark:border-white/10 transition-colors duration-mh-fast group-hover:text-sage-600 group-hover:border-sage-500/30">
          {icon}
        </span>
        <ArrowUpRight size={16} strokeWidth={1.5} className="text-ink-300 transition-transform duration-mh-fast ease-mh group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ink-500" />
      </span>
      <span className="text-sm font-medium text-ink-700 mt-3">{label}</span>
    </Link>
  )
}

/**
 * Concluir com check animado: o traço se desenha antes da tarefa sair da
 * lista. A lógica (doneTask) continua a mesma; isso é só o feedback.
 */
function CompleteButton({
  label, doneLabel, onComplete,
}: { label: string; doneLabel: string; onComplete: () => Promise<void> }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      disabled={done}
      onClick={async () => {
        setDone(true)
        try {
          await onComplete()
        } finally {
          // Se a tarefa continuar na lista (erro), o botão volta a ficar ativo.
          setTimeout(() => setDone(false), 1600)
        }
      }}
      className={cn(
        'relative w-full min-h-[50px] rounded-full inline-flex items-center justify-center gap-2.5',
        'text-[15px] font-medium text-bone-50 tap-press',
        'bg-sage-500 hover:bg-sage-600 disabled:cursor-default',
        'border border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_10px_24px_-12px_rgba(31,92,94,0.8)]',
        'transition-colors duration-mh-base ease-mh',
      )}
    >
      <AnimatedCheck checked={done} size={24} variant="inverse" />
      <span aria-live="polite">{done ? doneLabel : label}</span>
    </button>
  )
}
