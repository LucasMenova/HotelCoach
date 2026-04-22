'use client'

import { useState, useMemo } from 'react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import {
  Dumbbell, UtensilsCrossed, Sparkles, Users, Calendar,
  ChevronDown, ChevronUp, AlertTriangle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { cn } from '@/lib/utils'
import type { WellnessAutomationType } from '@/lib/types'

const automationIcons: Record<WellnessAutomationType, React.ReactNode> = {
  post_workout_cleanup: <Dumbbell size={18} strokeWidth={1.5} />,
  heavy_workout_nutrition: <UtensilsCrossed size={18} strokeWidth={1.5} />,
  equipment_cleaning: <Sparkles size={18} strokeWidth={1.5} />,
  guest_workout_protocol: <Users size={18} strokeWidth={1.5} />,
  idle_deep_clean: <Calendar size={18} strokeWidth={1.5} />,
}

const automationLabels: Record<WellnessAutomationType, string> = {
  post_workout_cleanup: 'wellness.postWorkout',
  heavy_workout_nutrition: 'wellness.heavyWorkout',
  equipment_cleaning: 'wellness.equipmentClean',
  guest_workout_protocol: 'wellness.guestProtocol',
  idle_deep_clean: 'wellness.idleClean',
}

type Tab = 'automations' | 'log' | 'equipment'

export default function ManagerWellnessPage() {
  const { t } = useTheme()
  const { wellnessAutomations, automationLogs, gymEquipment, wellnessSessions, toggleAutomation, addTicket } = useData()
  const { formatRelative, formatDate } = useLocalizedFormatters()
  const [tab, setTab] = useState<Tab>('automations')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const logsToday = useMemo(() =>
    automationLogs.filter(l => new Date(l.triggeredAt).getTime() >= today.getTime()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [automationLogs],
  )

  const countByAutomation = (automationId: string) =>
    logsToday.filter(l => l.automationId === automationId).length

  const mostRecentLog = (automationId: string) => {
    const sorted = [...automationLogs]
      .filter(l => l.automationId === automationId)
      .sort((a, b) => new Date(b.triggeredAt).getTime() - new Date(a.triggeredAt).getTime())
    return sorted[0] ?? null
  }

  const badgeColorByCount = (count: number) => {
    if (count === 0) return 'bg-ink-100 text-ink-400 dark:bg-ink-600 dark:text-ink-400'
    if (count <= 3) return 'bg-sage-50 text-sage-700 dark:bg-sage-900 dark:text-sage-300'
    return 'bg-status-attention-soft text-status-attention-text dark:bg-amber-900 dark:text-amber-300'
  }

  const findSession = (sessionId: string) =>
    wellnessSessions.find(s => s.id === sessionId) ?? null

  // Group logs by day for Tab 2
  const sortedLogs = useMemo(() =>
    [...automationLogs].sort((a, b) => new Date(b.triggeredAt).getTime() - new Date(a.triggeredAt).getTime()),
    [automationLogs],
  )

  const groupedLogs = useMemo(() => {
    const now = new Date()
    const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0)
    const yesterdayStart = new Date(todayStart); yesterdayStart.setDate(yesterdayStart.getDate() - 1)
    const weekStart = new Date(todayStart); weekStart.setDate(weekStart.getDate() - weekStart.getDay())

    const groups: { label: string; logs: typeof sortedLogs }[] = [
      { label: 'Hoje', logs: [] },
      { label: 'Ontem', logs: [] },
      { label: 'Esta semana', logs: [] },
      { label: 'Anteriores', logs: [] },
    ]

    for (const log of sortedLogs) {
      const d = new Date(log.triggeredAt)
      if (d >= todayStart) groups[0].logs.push(log)
      else if (d >= yesterdayStart) groups[1].logs.push(log)
      else if (d >= weekStart) groups[2].logs.push(log)
      else groups[3].logs.push(log)
    }

    return groups.filter(g => g.logs.length > 0)
  }, [sortedLogs])

  // Sort equipment by urgency for Tab 3
  const sortedEquipment = useMemo(() =>
    [...gymEquipment].sort((a, b) => {
      if (a.status === 'maintenance_due' && b.status !== 'maintenance_due') return -1
      if (a.status !== 'maintenance_due' && b.status === 'maintenance_due') return 1
      return b.totalHoursUsed - a.totalHoursUsed
    }),
    [gymEquipment],
  )

  const handleCreateTicket = (eq: typeof gymEquipment[0]) => {
    addTicket({
      id: crypto.randomUUID(),
      title: `Manutenção: ${eq.name}`,
      description: `Revisão preventiva para ${eq.name} (${eq.model}) — ${eq.totalHoursUsed}h de uso.`,
      area: eq.area,
      priority: 'high',
      status: 'open',
      photoUrl: '',
      reportedBy: 'system',
      reportedByName: 'Sistema',
      createdAt: new Date(),
    })
    toast.success(`Chamado criado para ${eq.name}`)
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'automations', label: t('wellness.automations') },
    { key: 'log', label: t('wellness.automationLog') },
    { key: 'equipment', label: t('wellness.equipment') },
  ]

  const statusColors: Record<string, { bg: string; text: string; border: string }> = {
    operational: { bg: 'bg-status-ready-soft dark:bg-green-900/20', text: 'text-status-ready-text dark:text-green-400', border: 'border-status-ready-border dark:border-green-800' },
    maintenance_due: { bg: 'bg-status-attention-soft dark:bg-amber-900/20', text: 'text-status-attention-text dark:text-amber-400', border: 'border-status-attention-border dark:border-amber-800' },
    maintenance_scheduled: { bg: 'bg-status-progress-soft dark:bg-blue-900/20', text: 'text-status-progress-text dark:text-blue-400', border: 'border-status-progress-border dark:border-blue-800' },
    offline: { bg: 'bg-status-alert-soft dark:bg-red-900/20', text: 'text-status-alert-text dark:text-red-400', border: 'border-status-alert-border dark:border-red-800' },
  }

  const statusLabel = (s: string) => {
    if (s === 'operational') return t('wellness.operational')
    if (s === 'maintenance_due') return t('wellness.maintenanceDue')
    if (s === 'offline') return t('wellness.offline')
    return s
  }

  const typeBadgeColors: Record<string, string> = {
    post_workout_cleanup: 'bg-sage-100 text-sage-700 dark:bg-sage-900 dark:text-sage-300',
    heavy_workout_nutrition: 'bg-status-alert-soft text-status-alert-text',
    equipment_cleaning: 'bg-status-progress-soft text-status-progress-text dark:bg-blue-900 dark:text-blue-300',
    guest_workout_protocol: 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300',
    idle_deep_clean: 'bg-status-attention-soft text-status-attention-text dark:bg-amber-900 dark:text-amber-300',
  }

  return (
    <>
      <Header title={t('wellness.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        {/* Tab strip */}
        <div className="flex gap-1 bg-bone-100 dark:bg-ink-500 rounded-xl p-1">
          {tabs.map(tb => (
            <button
              key={tb.key}
              onClick={() => setTab(tb.key)}
              className={cn(
                'flex-1 text-sm font-medium py-2 rounded-lg transition-colors',
                tab === tb.key
                  ? 'bg-white dark:bg-ink-600 text-ink-600 dark:text-white shadow-sm'
                  : 'text-ink-400 hover:text-ink-500 dark:hover:text-ink-200',
              )}
            >
              {tb.label}
            </button>
          ))}
        </div>

        {/* Tab 1 — Automations */}
        {tab === 'automations' && (
          <div className="space-y-3">
            {wellnessAutomations.map(auto => {
              const isOpen = expandedId === auto.id
              const todayCount = countByAutomation(auto.id)
              const lastLog = mostRecentLog(auto.id)
              return (
                <div key={auto.id} className="card-luxury overflow-hidden">
                  <div className="flex items-center gap-4 p-4">
                    <div className="w-10 h-10 rounded-lg bg-sage-100 dark:bg-sage-900 flex items-center justify-center flex-shrink-0 text-sage-600 dark:text-sage-300">
                      {automationIcons[auto.type]}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-ink-600 dark:text-white">{t(automationLabels[auto.type])}</p>
                      <p className="text-xs text-ink-400 line-clamp-1">{auto.description}</p>
                      {lastLog && (
                        <p className="text-[10px] text-ink-400 mt-0.5">
                          Última: {formatRelative(lastLog.triggeredAt)} — {lastLog.assignedToName}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0">
                      <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full', badgeColorByCount(todayCount))}>
                        {todayCount} {t('wellness.triggeredToday')}
                      </span>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={auto.enabled}
                          onChange={() => toggleAutomation(auto.id)}
                          className="sr-only peer"
                        />
                        <div className="w-9 h-5 bg-ink-200 dark:bg-ink-500 peer-focus:ring-2 peer-focus:ring-sage-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-sage-500" />
                      </label>
                      <button onClick={() => setExpandedId(isOpen ? null : auto.id)} className="text-ink-400">
                        {isOpen ? <ChevronUp size={16} strokeWidth={1.5} /> : <ChevronDown size={16} strokeWidth={1.5} />}
                      </button>
                    </div>
                  </div>
                  {isOpen && (
                    <div className="px-4 pb-4 border-t border-bone-100 dark:border-ink-500 pt-3 space-y-2">
                      <div className="flex flex-wrap gap-4 text-xs text-ink-500 dark:text-ink-300">
                        <span>{t('wellness.delay')}: {auto.delayMinutes} min</span>
                        <span>{t('wellness.assignTo')}: {auto.assignToRole}</span>
                        <span>{auto.enabled ? t('wellness.enabled') : t('wellness.disabled')}</span>
                      </div>
                      {lastLog && (() => {
                        const session = findSession(lastLog.sessionId)
                        return session ? (
                          <p className="text-[11px] text-ink-500 dark:text-ink-300">
                            Disparada por: {session.userName}, sessão de {session.durationMinutes}min
                          </p>
                        ) : null
                      })()}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* Tab 2 — Log */}
        {tab === 'log' && (
          <div className="space-y-4">
            {automationLogs.length === 0 ? (
              <div className="card-luxury p-8 text-center">
                <p className="text-sm text-ink-400">{t('wellness.noLogs')}</p>
              </div>
            ) : (
              groupedLogs.map(group => (
                <div key={group.label} className="space-y-2">
                  <h3 className="text-xs font-semibold text-ink-500 dark:text-ink-300 uppercase tracking-wider px-1">
                    {group.label}
                  </h3>
                  {group.logs.map(log => (
                    <div key={log.id} className="card-luxury p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-ink-600 dark:text-white">{log.description}</p>
                          <div className="flex flex-wrap items-center gap-2 mt-1.5">
                            <span className="text-xs text-ink-400">{formatRelative(log.triggeredAt)}</span>
                            <span className="text-xs text-ink-400">&middot;</span>
                            <span className="text-xs text-ink-400">{log.assignedToName}</span>
                          </div>
                        </div>
                        <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full flex-shrink-0', typeBadgeColors[log.automationType] || 'bg-bone-100 text-ink-500')}>
                          {t(automationLabels[log.automationType])}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 3 — Equipment */}
        {tab === 'equipment' && (
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-ink-600 dark:text-white">{t('wellness.equipmentStatus')}</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              {sortedEquipment.map(eq => {
                const pct = Math.min((eq.totalHoursUsed / eq.maintenanceIntervalHours) * 100, 100)
                const sc = statusColors[eq.status] || statusColors.operational
                const isDue = eq.status === 'maintenance_due'
                return (
                  <div
                    key={eq.id}
                    className={cn(
                      'card-luxury p-4 border-l-4',
                      isDue ? 'border-l-amber-400 border border-amber-300 dark:border-amber-700' : 'border-l-transparent',
                    )}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-sm font-medium text-ink-600 dark:text-white">{eq.name}</p>
                      <div className="flex items-center gap-2">
                        {isDue && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-status-attention-soft text-status-attention-text dark:bg-amber-900 dark:text-amber-300">
                            <AlertTriangle size={10} strokeWidth={1.5} />
                            Revisar
                          </span>
                        )}
                        <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full border', sc.bg, sc.text, sc.border)}>
                          {statusLabel(eq.status)}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-ink-400 mb-1">{t('wellness.model')}: {eq.model}</p>
                    <p className="text-xs text-ink-400 mb-3">
                      <span className="inline-flex items-center gap-1">
                        {t('wellness.area')}: {eq.area}
                      </span>
                    </p>
                    {/* Progress bar */}
                    <div className="mb-2">
                      <div className="flex justify-between text-[10px] text-ink-400 mb-1">
                        <span>{t('wellness.totalHours')}: {eq.totalHoursUsed}h</span>
                        <span>{t('wellness.maintenanceAt')}: {eq.maintenanceIntervalHours}h</span>
                      </div>
                      <div className="w-full h-1.5 bg-bone-100 dark:bg-ink-500 rounded-full overflow-hidden">
                        <div
                          className={cn(
                            'h-full rounded-full transition-all',
                            pct >= 90 ? 'bg-clay-300' : pct >= 70 ? 'bg-sage-400' : 'bg-sage-300',
                          )}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                    <div className="flex justify-between items-center text-[10px] text-ink-400">
                      <div className="space-y-0.5">
                        {eq.lastUsed && (
                          <span className="block">{t('wellness.lastUsedLabel')}: {formatRelative(eq.lastUsed)}</span>
                        )}
                        <span className="block">{eq.totalHoursUsed} {t('wellness.hoursUsed')}</span>
                      </div>
                      {isDue && (
                        <button
                          onClick={() => handleCreateTicket(eq)}
                          className="text-[11px] font-medium text-status-attention-text dark:text-amber-300 hover:underline inline-flex items-center gap-1"
                        >
                          <AlertTriangle size={12} strokeWidth={1.5} />
                          Abrir chamado
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </>
  )
}
