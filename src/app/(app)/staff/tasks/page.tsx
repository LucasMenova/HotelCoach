'use client'

import Link from 'next/link'
import Header from '@/components/layout/Header'
import { StatusBadge, SemaphoreDot } from '@/components/shared/StatusBadge'
import { useData } from '@/contexts/DataContext'
import { formatTime } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { CheckCircle2, Clock } from 'lucide-react'

export default function StaffTasksPage() {
  const { currentUser } = useAuth()
  const { t } = useTheme()
  const { checklists: checklistExecutions } = useData()

  const myTasks = checklistExecutions

  return (
    <div className="page-enter">
      <Header title={t('staffDash.myTasks')} />
      <div className="px-4 py-6 max-w-2xl mx-auto">
        <div className="mb-6">
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm mb-1">
            {t('staffDash.myTasks')}
          </h1>
          <p className="text-sm text-ink-400">
            {myTasks.filter((task) => task.status !== 'completed').length}{' '}
            {t('staffDash.pendingTasks')}
          </p>
        </div>

        {myTasks.length === 0 ? (
          <div className="text-center py-16">
            <CheckCircle2 size={48} strokeWidth={1.5} className="mx-auto text-sage-300 mb-3" />
            <p className="font-display text-lg text-ink-500">{t('staffDash.noTasks')}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {myTasks.map((exec) => (
              <Link
                key={exec.id}
                href={`/staff/checklists/${exec.id}`}
                className="card-luxury block p-4 hover:shadow-cc-md transition duration-cc-fast active:scale-[0.99]"
              >
                <div className="flex items-start gap-3">
                  <SemaphoreDot
                    status={
                      exec.status === 'completed'
                        ? 'green'
                        : exec.status === 'overdue'
                          ? 'red'
                          : 'yellow'
                    }
                    size="lg"
                  />
                  <div className="flex-1 min-w-0">
                    {/* Top row: title (flex-1 truncate) + meta on the right.
                        Flex-wrap lets metadata drop to a second line on narrow
                        viewports instead of overlapping the title. */}
                    <div className="flex items-baseline gap-3 flex-wrap">
                      <h3 className="font-medium text-ink-600 leading-snug flex-1 min-w-0 truncate">
                        {exec.templateName}
                      </h3>
                      <span className="text-[11px] font-mono text-bone-500 inline-flex items-center gap-1 shrink-0">
                        <Clock size={10} strokeWidth={1.5} />
                        {formatTime(exec.dueDate)}
                      </span>
                      <StatusBadge status={exec.status} size="sm" className="shrink-0" />
                    </div>
                    {exec.area ? (
                      <p className="text-[11.5px] text-ink-400 mt-1">{exec.area}</p>
                    ) : null}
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
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
