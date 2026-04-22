'use client'

// Staff Agora — brand v2.
// Brand book §7 "Componentes · Card agora": sage gradient with left
// sage-500 rule marks the checklist currently in-flight. Hero display
// is centered on mobile (staff primarily uses the phone).
//
// Layout (mobile-first, readable on 360px):
//   1. HeroGreeting (centered, size=sm) — "Bom dia, Maria"
//   2. Progress card — big Fraunces numerator over bone-100 dots
//   3. Agora card — highlights the currently in_progress checklist
//   4. List of remaining tasks as default cards
//   5. FAB "Reportar problema" (ink primary, rounded pill)

import Link from 'next/link'
import Header from '@/components/layout/Header'
import { StatusBadge, SemaphoreDot } from '@/components/shared/StatusBadge'
import { HeroGreeting } from '@/components/shared/HeroGreeting'
import { Card } from '@/components/ui/Card'
import { useData } from '@/contexts/DataContext'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { getGreeting, formatTime, getStaffRoleLabel } from '@/lib/utils'
import { Plus, CheckCircle2, Circle, ChevronRight, Clock } from 'lucide-react'
import toast from 'react-hot-toast'

export default function StaffDashboard() {
  const { currentUser } = useAuth()
  const { checklists: checklistExecutions } = useData()
  const { t } = useTheme()
  const greeting = getGreeting()
  const firstName = currentUser?.name.split(' ')[0] || 'Maria'

  // Filter tasks by staff role
  const myChecklists = checklistExecutions.filter(c => {
    if (!currentUser?.staffRole) return true
    if (currentUser.staffRole === 'housekeeper') return ['Suíte Master', 'Suítes', 'Sala de Jantar'].includes(c.area)
    if (currentUser.staffRole === 'chef') return ['Cozinha'].includes(c.area)
    if (currentUser.staffRole === 'pool_tech') return c.area === 'Piscina'
    if (currentUser.staffRole === 'gardener') return c.area === 'Jardim'
    return c.assignedTo === currentUser.id
  })

  const statusToDot: Record<string, 'green' | 'yellow' | 'red'> = {
    completed: 'green',
    in_progress: 'yellow',
    pending: 'yellow',
    overdue: 'red',
  }

  const completedToday = myChecklists.filter(c => c.status === 'completed').length
  const totalToday = myChecklists.length
  const nowChecklist = myChecklists.find(c => c.status === 'in_progress')
  const pendingChecklists = myChecklists.filter(c => c !== nowChecklist)
  const allDone = completedToday === totalToday && totalToday > 0

  return (
    <div className="page-enter min-h-screen bg-cc-surface">
      <Header />
      <div className="px-4 py-8 max-w-2xl mx-auto space-y-8">

        {/* Hero greeting — centered on mobile */}
        <HeroGreeting
          greeting={greeting}
          firstName={firstName}
          accent={allDone ? ' pronta.' : '.'}
          subtitle={currentUser?.staffRole ? getStaffRoleLabel(currentUser.staffRole) : undefined}
          size="sm"
          centered
        />

        {/* Today's Progress */}
        <Card padding="lg" className="text-center">
          <p className="cc-kicker mb-4">{t('staffDash.progress')}</p>
          <div className="flex items-center justify-center gap-2 mb-5 flex-wrap">
            {myChecklists.length === 0 ? (
              <span className="text-bone-400 font-mono text-[11px]">—</span>
            ) : (
              myChecklists.map((c, i) =>
                c.status === 'completed' ? (
                  <CheckCircle2
                    key={i}
                    size={22}
                    strokeWidth={1.5}
                    className="text-sage-500"
                  />
                ) : (
                  <Circle key={i} size={22} strokeWidth={1.5} className="text-bone-300" />
                ),
              )
            )}
          </div>
          <p className="font-display text-[64px] leading-none text-ink-700 mb-1 tracking-[-0.015em]">
            {completedToday}
            <span className="text-[28px] text-bone-400">/{totalToday || 0}</span>
          </p>
          <p className="text-[13px] text-cc-text-muted">{t('staffDash.tasksCompleted')}</p>
          {allDone ? (
            <p className="font-display italic text-[16px] text-sage-600 mt-4">
              {t('staffDash.allDone')}
            </p>
          ) : null}
        </Card>

        {/* Agora — checklist em andamento */}
        {nowChecklist ? (
          <Link
            href={`/staff/checklists/${nowChecklist.id}`}
            className="block active:scale-[0.99] transition duration-cc-fast"
          >
            <Card variant="agora" padding="lg">
              <div className="flex items-baseline gap-3 mb-3">
                <p className="cc-kicker text-sage-600">
                  Agora · {formatTime(nowChecklist.dueDate)}
                </p>
              </div>
              <h3 className="font-display text-[22px] text-ink-700 leading-tight mb-2">
                {nowChecklist.templateName}
              </h3>
              <p className="text-[13px] text-ink-500 mb-4">
                {nowChecklist.items.filter((i) => i.completed).length} de{' '}
                {nowChecklist.items.length} itens · em andamento
              </p>
              <div className="flex items-center gap-3">
                <div className="flex-1 h-1.5 bg-white/60 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full bg-sage-500 transition-[width] duration-500"
                    style={{ width: `${nowChecklist.completionPercentage}%` }}
                  />
                </div>
                <span className="font-mono text-[11px] text-sage-600 tabular-nums">
                  {nowChecklist.completionPercentage}%
                </span>
              </div>
              <div className="flex items-center gap-1.5 mt-4 text-[12.5px] text-sage-600 font-medium">
                Continuar
                <ChevronRight size={14} strokeWidth={1.5} />
              </div>
            </Card>
          </Link>
        ) : null}

        {/* My Checklists (remaining) */}
        <section>
          <h2 className="font-display text-[22px] text-ink-700 leading-tight mb-4">
            {t('staffDash.myTasks')}
          </h2>
          {pendingChecklists.length === 0 && !nowChecklist ? (
            <Card variant="quiet" padding="lg">
              <p className="cc-kicker mb-3 text-bone-400">Nada agora</p>
              <p className="font-display italic text-[22px] leading-snug text-bone-50">
                {t('staffDash.noTasks') || 'Tudo pronto para hoje'}
                <em className="text-clay-300 not-italic">.</em>
              </p>
              <p className="text-[13px] text-ink-200 mt-3 leading-relaxed">
                {t('staffDash.enjoyDay') || 'Fica à vontade.'}
              </p>
            </Card>
          ) : pendingChecklists.length === 0 ? (
            <p className="text-[13px] text-cc-text-muted italic text-center py-4">
              Nada mais pendente.
            </p>
          ) : (
            <div className="space-y-3">
              {pendingChecklists.map((exec) => (
                <Link
                  key={exec.id}
                  href={`/staff/checklists/${exec.id}`}
                  className="block active:scale-[0.98] transition duration-cc-fast"
                >
                  <Card>
                    <div className="flex items-start gap-3">
                      <SemaphoreDot status={statusToDot[exec.status]} size="lg" />
                      <div className="flex-1 min-w-0">
                        {/* Top row wraps on narrow screens so time + badge
                            never overlap the title. */}
                        <div className="flex items-baseline gap-3 flex-wrap">
                          <h3 className="font-medium text-ink-600 leading-snug flex-1 min-w-0 truncate">
                            {exec.templateName}
                          </h3>
                          <span className="text-[11px] font-mono text-bone-500 inline-flex items-center gap-1 shrink-0">
                            <Clock size={10} strokeWidth={1.5} />
                            {formatTime(exec.dueDate)}
                          </span>
                          <StatusBadge
                            status={exec.status}
                            size="sm"
                            className="shrink-0"
                          />
                        </div>
                        <div className="flex items-center gap-2.5 mt-3">
                          <div className="flex-1 h-1.5 bg-bone-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-[width] duration-500 ${
                                exec.completionPercentage === 100
                                  ? 'bg-sage-500'
                                  : exec.status === 'overdue'
                                    ? 'bg-clay-400'
                                    : 'bg-clay-300'
                              }`}
                              style={{ width: `${exec.completionPercentage}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-ink-400 shrink-0 min-w-[32px] text-right">
                            {exec.completionPercentage}%
                          </span>
                        </div>
                      </div>
                    </div>
                  </Card>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Report Problem FAB */}
        <div className="fixed bottom-24 md:bottom-8 right-4 left-4 md:left-auto md:right-6 md:w-auto">
          <button
            onClick={() => toast.success(t('staff.reportFormOpened'))}
            className="w-full md:w-auto flex items-center justify-center gap-2 bg-ink-600 hover:bg-ink-700 text-white rounded-full px-6 py-4 shadow-cc-lg font-medium transition duration-cc-fast hover:scale-[1.02] active:scale-[0.98]"
          >
            <Plus size={20} strokeWidth={1.5} />
            {t('staff.reportProblem')}
          </button>
        </div>
      </div>
    </div>
  )
}
