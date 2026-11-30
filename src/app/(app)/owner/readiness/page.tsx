'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import {
  Home, ChefHat, Waves, Car, Bed, Sparkles,
  Clock, AlertCircle, ArrowLeft, CheckCircle2, Circle, ChevronRight,
} from 'lucide-react'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { SemaphoreDot } from '@/components/shared/StatusBadge'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import type { SemaphoreArea, InventoryItem, ChecklistExecution } from '@/lib/types'

const iconMap: Record<string, React.ReactNode> = {
  home: <Home size={18} strokeWidth={1.5} />,
  chefHat: <ChefHat size={18} strokeWidth={1.5} />,
  waves: <Waves size={18} strokeWidth={1.5} />,
  car: <Car size={18} strokeWidth={1.5} />,
  bed: <Bed size={18} strokeWidth={1.5} />,
  sparkles: <Sparkles size={18} strokeWidth={1.5} />,
}

// Superfície de vidro tingida por status (semaphore-*) + tom de texto.
const statusColorMap: Record<string, { surface: string; text: string }> = {
  green: { surface: 'semaphore-green', text: 'text-status-ready-text' },
  yellow: { surface: 'semaphore-yellow', text: 'text-status-attention-text' },
  red: { surface: 'semaphore-red', text: 'text-status-alert-text' },
}

interface AreaTask {
  id: string
  name: string
  status: 'completed' | 'in_progress' | 'pending' | 'overdue'
  assignee: string
  dueTime?: string
  completion?: number
  notes?: string
}

// Map semaphore areas to their related tasks from checklists, tickets, inventory
function getAreaTasks(areaId: string, inventoryItems: InventoryItem[], checklistExecutions: ChecklistExecution[]): AreaTask[] {
  switch (areaId) {
    case 'house':
      return [
        ...checklistExecutions
          .filter(c => c.area === 'Todo o Hotel')
          .map(c => ({
            id: c.id,
            name: c.templateName,
            status: c.status,
            assignee: c.assignedToName,
            dueTime: c.dueDate.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' }),
            completion: c.completionPercentage,
          })),
        {
          id: 'house-security',
          name: 'Verificação de câmeras e alarmes',
          status: 'completed' as const,
          assignee: 'Pedro Alves',
          dueTime: '22:00',
          completion: 100,
        },
      ]
    case 'kitchen':
      return [
        {
          id: 'kitchen-prep',
          name: 'Preparação do almoço',
          status: checklistExecutions.find(c => c.templateName.includes('Preparação'))?.status || 'pending' as const,
          assignee: 'João Ferreira',
          dueTime: '11:00',
          completion: 0,
        },
        ...inventoryItems
          .filter(i => (i.category === 'food' || i.category === 'beverage') && i.status !== 'ok')
          .map(i => ({
            id: i.id,
            name: `Repor estoque: ${i.name}`,
            status: i.status === 'critical' ? 'overdue' as const : 'pending' as const,
            assignee: 'Fernanda Oliveira',
            notes: `${i.currentQuantity}/${i.minimumThreshold} ${i.unit}`,
          })),
      ]
    case 'pool':
      return [
        {
          id: 'pool-setup',
          name: 'Setup de Piscina',
          status: checklistExecutions.find(c => c.templateName.includes('Piscina'))?.status || 'completed' as const,
          assignee: 'Roberto Lima',
          dueTime: '09:00',
          completion: 100,
        },
        {
          id: 'pool-ph',
          name: 'Verificação de pH e cloro',
          status: 'completed' as const,
          assignee: 'Roberto Lima',
          notes: 'pH 7.4 — Cloro 2.1 ppm — Ideal',
          completion: 100,
        },
        {
          id: 'pool-towels',
          name: 'Toalhas e espreguiçadeiras',
          status: 'completed' as const,
          assignee: 'Roberto Lima',
          completion: 100,
        },
      ]
    case 'vehicles':
      return [
        {
          id: 'car-range',
          name: 'Range Rover — revisão e abastecimento',
          status: 'completed' as const,
          assignee: 'Pedro Alves',
          notes: 'Tanque cheio, lavado e revisado',
          completion: 100,
        },
        {
          id: 'car-mercedes',
          name: 'Mercedes S-Class — revisão e abastecimento',
          status: 'completed' as const,
          assignee: 'Pedro Alves',
          notes: 'Tanque cheio, interior limpo',
          completion: 100,
        },
      ]
    case 'suites':
      return [
        {
          id: 'suite-master',
          name: 'Arrumação Suíte Master',
          status: checklistExecutions.find(c => c.templateName.includes('Suíte Master'))?.status || 'in_progress' as const,
          assignee: 'Maria Santos',
          dueTime: '10:00',
          completion: checklistExecutions.find(c => c.templateName.includes('Suíte Master'))?.completionPercentage || 63,
        },
        {
          id: 'suite-turndown',
          name: 'Turn-Down Service',
          status: 'pending' as const,
          assignee: 'Maria Santos',
          dueTime: '20:00',
          completion: 0,
        },
        {
          id: 'suite-amenities',
          name: 'Verificar amenities das suítes',
          status: inventoryItems.find(i => i.name.includes('Sabonete'))?.status === 'low' ? 'pending' as const : 'completed' as const,
          assignee: 'Ana Costa',
          notes: inventoryItems.find(i => i.name.includes('Sabonete'))?.status === 'low' ? 'Estoque baixo de sabonete Acqua Di Parma' : undefined,
        },
      ]
    case 'spa':
      return [
        {
          id: 'spa-pilates',
          name: 'Preparar sala de pilates',
          status: 'completed' as const,
          assignee: 'Ana Costa',
          completion: 100,
        },
        {
          id: 'spa-aroma',
          name: 'Aromatizador e ambiente',
          status: 'completed' as const,
          assignee: 'Ana Costa',
          notes: 'Diptyque Baies ativo',
          completion: 100,
        },
      ]
    default:
      return []
  }
}

function getTaskStatusIcon(status: string) {
  switch (status) {
    case 'completed': return <CheckCircle2 size={16} strokeWidth={1.5} className="text-sage-500" />
    case 'in_progress': return <Clock size={16} strokeWidth={1.5} className="text-status-progress-dot" />
    case 'pending': return <Circle size={16} strokeWidth={1.5} className="text-ink-300" />
    case 'overdue': return <AlertCircle size={16} strokeWidth={1.5} className="text-status-alert-dot" />
    default: return <Circle size={16} strokeWidth={1.5} className="text-ink-300" />
  }
}

export default function ReadinessPage() {
  const { semaphore: semaphoreAreas, tickets: maintenanceTickets, inventory: inventoryItems, checklists: checklistExecutions } = useData()
  const { t } = useTheme()
  const [selectedArea, setSelectedArea] = useState<SemaphoreArea | null>(null)

  const getAreaStatusLabel = (status: string): string =>
    status === 'green' ? t('readiness.ready') : status === 'yellow' ? t('readiness.attention') : t('readiness.actionNeeded')

  const getTaskStatusLabel = (status: string): string => {
    const map: Record<string, string> = {
      completed: t('checklists.completed'),
      in_progress: t('checklists.inProgress'),
      pending: t('checklists.pending'),
      overdue: t('checklists.overdue'),
    }
    return map[status] || status
  }

  const overallGreen = semaphoreAreas.filter(a => a.status === 'green').length
  const overallTotal = semaphoreAreas.length
  const overallPct = overallTotal > 0 ? (overallGreen / overallTotal) * 100 : 0
  const allReady = overallTotal > 0 && overallGreen === overallTotal

  return (
    <div>
      <Header title={t('readiness.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">

        {/* ═══ VISÃO GERAL ═══ */}
        {!selectedArea && (
          <Reveal key="overview" className="space-y-8">
            <header>
              <p className="kicker mb-3">{t('readiness.overallReadiness')}</p>
              <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[28px] md:text-[34px] lg:text-mh-display-l">
                {t('readiness.title')}
              </h1>
              <p className="text-sm text-ink-400 mt-2">
                <span className="font-mono tabular-nums">{overallGreen}/{overallTotal}</span> {t('readiness.areasReady')}
                {overallGreen < overallTotal && ` · ${overallTotal - overallGreen} ${t('readiness.withAttention')}`}
              </p>
            </header>

            {overallTotal === 0 ? (
              <div className="card-luxury">
                <EmptyState title={t('readiness.title')} meta={t('owner.houseMonitored')} />
              </div>
            ) : (
              <>
                {/* Overall progress */}
                <div className={cn(allReady ? 'cc-card-agora' : 'card-luxury', 'p-6')}>
                  <div className="flex items-end justify-between gap-4 mb-4">
                    <div>
                      <p className="mono-label">{t('readiness.overallReadiness')}</p>
                      <p className="font-display text-[40px] leading-none tracking-[-0.025em] text-ink-700 mt-2 tabular-nums">
                        <CountUp value={overallPct} format={(n) => `${Math.round(n)}%`} />
                      </p>
                    </div>
                    <span className={cn(
                      'text-[11.5px] font-medium px-2.5 py-1 rounded-full border',
                      allReady
                        ? 'bg-status-ready-soft text-status-ready-text border-status-ready-border'
                        : 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
                    )}>
                      {allReady ? t('readiness.ready') : `${overallTotal - overallGreen} ${t('readiness.withAttention')}`}
                    </span>
                  </div>
                  <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
                    <div
                      className={cn('h-full rounded-full transition-[width] duration-mh-slow ease-mh', allReady ? 'bg-sage-500' : 'bg-clay-400')}
                      style={{ width: `${overallPct}%` }}
                    />
                  </div>
                </div>

                {/* Area grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {semaphoreAreas.map(area => {
                    const colors = statusColorMap[area.status]
                    const tasks = getAreaTasks(area.id, inventoryItems, checklistExecutions)
                    const completedTasks = tasks.filter(t => t.status === 'completed').length
                    const overdueTasks = tasks.filter(t => t.status === 'overdue').length

                    return (
                      <button
                        key={area.id}
                        type="button"
                        onClick={() => setSelectedArea(area)}
                        className={cn('group card-luxury border p-5 text-left', colors.surface)}
                      >
                        <div className="flex items-start justify-between mb-4">
                          <span className={cn('inline-flex h-9 w-9 items-center justify-center rounded-full bg-bone-100', colors.text)}>
                            {iconMap[area.icon] ?? <Home size={18} strokeWidth={1.5} />}
                          </span>
                          <span className="flex items-center gap-2">
                            <SemaphoreDot status={area.status} size="sm" />
                            <span className={cn('text-xs font-medium', colors.text)}>
                              {getAreaStatusLabel(area.status)}
                            </span>
                          </span>
                        </div>
                        <h3 className="font-display text-[18px] leading-snug text-ink-700">{area.name}</h3>
                        <p className="text-xs text-ink-500 mt-1 leading-relaxed">{area.summary}</p>
                        <div className="mt-4 flex items-center gap-3 text-[11px] text-ink-400">
                          <span className="flex items-center gap-1 font-mono tabular-nums"><CheckCircle2 size={11} strokeWidth={1.5} /> {completedTasks}/{tasks.length} {t('readiness.tasks')}</span>
                          {overdueTasks > 0 && (
                            <span className="flex items-center gap-1 text-status-alert"><AlertCircle size={11} strokeWidth={1.5} /> {overdueTasks} {overdueTasks > 1 ? t('readiness.overdueMultiple') : t('readiness.overdue')}</span>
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

        {/* ═══ AREA DETAIL VIEW ═══ */}
        {selectedArea && (
          <Reveal key={`area-${selectedArea.id}`}>
            <button
              type="button"
              onClick={() => setSelectedArea(null)}
              className="group cc-btn-ghost !px-3 !py-1.5 mb-4 -ml-1"
            >
              <ArrowLeft size={16} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
              {t('back')}
            </button>

            <div className={cn('card-luxury border p-6 mb-6', statusColorMap[selectedArea.status].surface)}>
              <div className="flex items-center gap-4 mb-3">
                <span className={cn('inline-flex h-12 w-12 items-center justify-center rounded-full bg-bone-100', statusColorMap[selectedArea.status].text)}>
                  {iconMap[selectedArea.icon] ?? <Home size={18} strokeWidth={1.5} />}
                </span>
                <div>
                  <p className="kicker mb-1">{t('readiness.title')}</p>
                  <h2 className="font-display text-[28px] leading-tight tracking-[-0.02em] text-ink-700">{selectedArea.name}</h2>
                  <div className="flex items-center gap-2 mt-1">
                    <SemaphoreDot status={selectedArea.status} size="sm" />
                    <span className={cn('text-xs font-medium', statusColorMap[selectedArea.status].text)}>
                      {getAreaStatusLabel(selectedArea.status)}
                    </span>
                  </div>
                </div>
              </div>
              <p className="text-sm text-ink-600 leading-relaxed">{selectedArea.summary}</p>

              {selectedArea.details && selectedArea.details.length > 0 && (
                <div className="mt-4 pt-4 border-t border-bone-200 space-y-1.5">
                  {selectedArea.details.map((detail, i) => (
                    <p key={i} className="text-xs text-ink-500 flex items-center gap-2">
                      <span className="w-1 h-1 rounded-full bg-ink-400 flex-shrink-0" />
                      {detail}
                    </p>
                  ))}
                </div>
              )}
            </div>

            {/* Tasks */}
            <h3 className="kicker mb-3">{t('readiness.linkedTasks')}</h3>
            <div className="space-y-2">
              {getAreaTasks(selectedArea.id, inventoryItems, checklistExecutions).map(task => (
                <div key={task.id} className="card-luxury p-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex-shrink-0">{getTaskStatusIcon(task.status)}</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <p className={cn(
                          'text-sm font-medium',
                          task.status === 'completed' ? 'text-ink-400 line-through decoration-ink-300' : 'text-ink-700'
                        )}>
                          {task.name}
                        </p>
                        <span className={cn(
                          'text-[10.5px] font-medium px-2 py-0.5 rounded-full flex-shrink-0 border',
                          task.status === 'completed' ? 'bg-status-ready-soft text-status-ready-text border-status-ready-border' :
                          task.status === 'in_progress' ? 'bg-status-progress-soft text-status-progress-text border-status-progress-border' :
                          task.status === 'overdue' ? 'bg-status-alert-soft text-status-alert-text border-status-alert-border' :
                          'bg-bone-100 text-ink-400 border-bone-200'
                        )}>
                          {getTaskStatusLabel(task.status)}
                        </span>
                      </div>
                      <p className="text-xs text-ink-400 mt-1">
                        {task.assignee}
                        {task.dueTime && <span className="font-mono text-[11px]"> · até {task.dueTime}</span>}
                      </p>
                      {task.notes && (
                        <p className="text-xs text-ink-500 mt-2 bg-bone-100 rounded-[12px] px-3 py-1.5">{task.notes}</p>
                      )}
                      {task.completion !== undefined && task.status !== 'completed' && task.status !== 'pending' && (
                        <div className="mt-2.5 flex items-center gap-2">
                          <div className="flex-1 h-1.5 bg-bone-100 rounded-full overflow-hidden">
                            <div className="h-full bg-sage-500 rounded-full transition-[width] duration-mh-slow ease-mh" style={{ width: `${task.completion}%` }} />
                          </div>
                          <span className="font-mono text-[10.5px] text-ink-400 tabular-nums">{task.completion}%</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Status explanation for owners */}
            {selectedArea.status !== 'green' && (
              <div className="mt-5 p-4 bg-status-attention-soft rounded-[16px] border border-status-attention-border">
                <div className="flex items-start gap-2.5">
                  <AlertCircle size={16} strokeWidth={1.5} className="text-status-attention-text mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-xs font-medium text-status-attention-text">{t('readiness.notReady')}</p>
                    <p className="text-xs text-status-attention-text mt-0.5 leading-relaxed opacity-90">
                      {selectedArea.status === 'yellow'
                        ? t('readiness.yellowMsg')
                        : t('readiness.redMsg')
                      }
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
