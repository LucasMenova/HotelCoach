'use client'

/**
 * Dashboard do funcionário (camareira, garçom, recepção, etc).
 *
 * Foco: tarefas do dia, tickets atribuídos, próximos turnos.
 * Diferente do /manager (visão geral) e /owner (estratégico).
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import {
  CheckCircle2, Clock, Wrench, ChevronRight, Calendar, ListChecks, MapPin,
} from 'lucide-react'
import Header from '@/components/layout/Header'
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

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header />
      <div className="px-6 md:px-10 lg:px-16 py-8 md:py-10 max-w-[1280px] mx-auto space-y-8">
        <header>
          <p className="text-[11px] uppercase tracking-wider text-ink-400 font-mono">
            {new Date().toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.02em] text-[36px] md:text-[44px] mt-1">
            {greeting}{firstName ? `, ${firstName}` : ''}.
          </h1>
          <p className="text-sm text-ink-500 mt-3">
            {tasks.length} {tasks.length === 1 ? tt('staffDash.pendingTaskOne', 'tarefa pendente') : tt('staffDash.pendingTaskMany', 'tarefas pendentes')} ·
            {' '}{tickets.length} {tickets.length === 1 ? tt('staffDash.openTicketOne', 'chamado aberto') : tt('staffDash.openTicketMany', 'chamados abertos')}
          </p>
        </header>

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">{tt('common.loading', 'Carregando…')}</div>
        ) : (
          <>
            {shifts[0] && (
              <section>
                <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-3">
                  {tt('staffDash.nextShift', 'Próximo turno')}
                </h2>
                <div className="card-luxury p-4 flex items-center gap-3">
                  <Calendar size={18} strokeWidth={1.5} className="text-ink-500 shrink-0" />
                  <div className="flex-1">
                    <div className="font-medium text-ink-700">
                      {new Date(shifts[0].start_time).toLocaleString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      {' → '}
                      {new Date(shifts[0].end_time).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}
                    </div>
                    {shifts[0].role && <div className="text-xs text-ink-500">{shifts[0].role}</div>}
                  </div>
                </div>
              </section>
            )}

            <section>
              <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-3 inline-flex items-center gap-2">
                <ListChecks size={12} strokeWidth={1.5} />
                {tt('staffDash.yourTasks', 'Suas tarefas')}
              </h2>
              {tasks.length === 0 ? (
                <div className="card-luxury p-10 text-center text-sm text-ink-400">
                  {tt('staffDash.nothingPending', 'Nada pendente · bom trabalho.')}
                </div>
              ) : (
                <div className="space-y-2">
                  {tasks.map(task => (
                    <div key={task.id} className={cn('card-luxury p-4 flex items-center gap-3',
                      task.status === 'in_progress' && 'border-l-4 border-l-clay-400')}>
                      <div className={cn('w-2 h-2 rounded-full shrink-0',
                        task.priority === 'urgent' ? 'bg-clay-500 animate-pulse' :
                        task.priority === 'high' ? 'bg-clay-400' :
                        task.priority === 'low' ? 'bg-bone-300' : 'bg-sage-500')} />
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-ink-700">
                          {tt('staffDash.room', 'Quarto')} {task.room_id.replace('rm-', '')} · {hkKindLabel(task.kind, tt)}
                        </div>
                        {task.notes && <div className="text-[11px] text-ink-500 mt-0.5">{task.notes}</div>}
                      </div>
                      <div className="flex gap-2 shrink-0">
                        {task.status === 'pending' && (
                          <button onClick={() => startTask(task.id)}
                            className="text-[11px] px-3 py-1.5 rounded-full bg-clay-50 text-clay-700 hover:bg-clay-100">
                            {tt('staffDash.start', 'Iniciar')}
                          </button>
                        )}
                        {task.status === 'in_progress' && (
                          <button onClick={() => doneTask(task.id)}
                            className="text-[11px] px-3 py-1.5 rounded-full bg-sage-50 text-sage-700 hover:bg-sage-100 inline-flex items-center gap-1">
                            <CheckCircle2 size={11} strokeWidth={1.5} />{tt('staffDash.finish', 'Concluir')}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {tickets.length > 0 && (
              <section>
                <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-3 inline-flex items-center gap-2">
                  <Wrench size={12} strokeWidth={1.5} />
                  {tt('staffDash.tickets', 'Chamados')} ({tickets.length})
                </h2>
                <div className="space-y-2">
                  {tickets.map(t => (
                    <Link key={t.id} href={`/manager/maintenance/${t.id}`}
                      className="card-luxury p-3 flex items-center gap-3 hover:border-sage-300 transition-colors">
                      <div className={cn('w-2 h-2 rounded-full shrink-0',
                        t.priority === 'urgent' ? 'bg-clay-500 animate-pulse' :
                        t.priority === 'high' ? 'bg-clay-400' : 'bg-bone-300')} />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm text-ink-700">{t.title}</div>
                        {t.area && (
                          <div className="text-[11px] text-ink-500 inline-flex items-center gap-1">
                            <MapPin size={10} strokeWidth={1.5} />{t.area}
                          </div>
                        )}
                      </div>
                      <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 shrink-0" />
                    </Link>
                  ))}
                </div>
              </section>
            )}

            <section>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Link href="/staff/tasks" className="card-luxury p-4 hover:border-sage-300 transition-colors text-center">
                  <ListChecks size={20} strokeWidth={1.5} className="mx-auto text-ink-500 mb-1" />
                  <div className="text-xs text-ink-700">{tt('staffDash.allTasks', 'Todas as tarefas')}</div>
                </Link>
                <Link href="/staff/tickets" className="card-luxury p-4 hover:border-sage-300 transition-colors text-center">
                  <Wrench size={20} strokeWidth={1.5} className="mx-auto text-ink-500 mb-1" />
                  <div className="text-xs text-ink-700">{tt('staffDash.maintenance', 'Manutenção')}</div>
                </Link>
                <Link href="/staff/chat" className="card-luxury p-4 hover:border-sage-300 transition-colors text-center">
                  <Clock size={20} strokeWidth={1.5} className="mx-auto text-ink-500 mb-1" />
                  <div className="text-xs text-ink-700">{tt('nav.chat', 'Chat')}</div>
                </Link>
                <Link href="/settings" className="card-luxury p-4 hover:border-sage-300 transition-colors text-center">
                  <Calendar size={20} strokeWidth={1.5} className="mx-auto text-ink-500 mb-1" />
                  <div className="text-xs text-ink-700">{tt('staffDash.myProfile', 'Meu perfil')}</div>
                </Link>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}

