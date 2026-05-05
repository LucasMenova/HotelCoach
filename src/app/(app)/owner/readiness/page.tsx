'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import {
  Home, ChefHat, Waves, Car, Bed, Sparkles, ChevronDown, ChevronUp,
  CircleCheck, Clock, AlertCircle, X, ArrowLeft, CheckCircle2, Circle
} from 'lucide-react'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import type { SemaphoreArea, InventoryItem, ChecklistExecution } from '@/lib/types'

const iconMap: Record<string, React.ReactNode> = {
  home: <Home size={22} strokeWidth={1.5} />,
  chefHat: <ChefHat size={22} strokeWidth={1.5} />,
  waves: <Waves size={22} strokeWidth={1.5} />,
  car: <Car size={22} strokeWidth={1.5} />,
  bed: <Bed size={22} strokeWidth={1.5} />,
  sparkles: <Sparkles size={22} strokeWidth={1.5} />,
}

const statusColorMap: Record<string, { bg: string; border: string; text: string; dot: string }> = {
  green: { bg: 'bg-status-ready-soft', border: 'border-status-ready-border', text: 'text-status-ready-text', dot: 'bg-sage-400' },
  yellow: { bg: 'bg-status-attention-soft', border: 'border-status-attention-border', text: 'text-status-attention-text', dot: 'bg-status-attention-soft0' },
  red: { bg: 'bg-status-alert-soft', border: 'border-status-alert-border', text: 'text-status-alert-text', dot: 'bg-status-alert-soft0' },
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
    case 'completed': return <CheckCircle2 size={16} strokeWidth={1.5} className="text-green-500" />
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

  return (
    <div className="page-enter">
      <Header title={t('readiness.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">

        {/* Header */}
        {!selectedArea && (
          <>
            <div className="mb-6">
              <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('readiness.title')}</h1>
              <p className="text-sm text-ink-400">
                {overallGreen}/{overallTotal} {t('readiness.areasReady')}
                {overallGreen < overallTotal && ` — ${overallTotal - overallGreen} ${t('readiness.withAttention')}`}
              </p>
            </div>

            {/* Overall progress */}
            <div className="card-luxury p-5 mb-5">
              <div className="flex items-center justify-between mb-3">
                <p className="text-sm font-medium text-ink-600">{t('readiness.overallReadiness')}</p>
                <span className={cn(
                  'text-xs font-medium px-2 py-0.5 rounded-full',
                  overallGreen === overallTotal ? 'bg-status-ready-soft text-status-ready-text' : 'bg-status-attention-soft text-status-attention-text'
                )}>
                  {Math.round((overallGreen / overallTotal) * 100)}%
                </span>
              </div>
              <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
                <div
                  className={cn('h-full rounded-full transition-all duration-700', overallGreen === overallTotal ? 'bg-sage-400' : 'bg-clay-300')}
                  style={{ width: `${(overallGreen / overallTotal) * 100}%` }}
                />
              </div>
            </div>

            {/* Area grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {semaphoreAreas.map(area => {
                const colors = statusColorMap[area.status]
                const tasks = getAreaTasks(area.id, inventoryItems, checklistExecutions)
                const completedTasks = tasks.filter(t => t.status === 'completed').length
                const overdueTasks = tasks.filter(t => t.status === 'overdue').length

                return (
                  <button
                    key={area.id}
                    onClick={() => setSelectedArea(area)}
                    className={cn(
                      'card-luxury p-4 text-left transition-all hover:shadow-luxury-md border',
                      colors.bg, colors.border
                    )}
                  >
                    <div className="flex items-start justify-between mb-3">
                      <span className={cn('opacity-70', colors.text)}>
                        {iconMap[area.icon]}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <div className={cn('w-2 h-2 rounded-full', colors.dot)} />
                        <span className={cn('text-xs font-medium', colors.text)}>
                          {getAreaStatusLabel(area.status)}
                        </span>
                      </div>
                    </div>
                    <h3 className="font-medium text-ink-600 text-sm">{area.name}</h3>
                    <p className="text-xs text-ink-500 mt-0.5">{area.summary}</p>
                    <div className="mt-3 flex items-center gap-3 text-[11px] text-ink-400">
                      <span className="flex items-center gap-1"><CheckCircle2 size={11} strokeWidth={1.5} /> {completedTasks}/{tasks.length} {t('readiness.tasks')}</span>
                      {overdueTasks > 0 && (
                        <span className="flex items-center gap-1 text-status-alert-dot"><AlertCircle size={11} strokeWidth={1.5} /> {overdueTasks} {overdueTasks > 1 ? t('readiness.overdueMultiple') : t('readiness.overdue')}</span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </>
        )}

        {/* ═══ AREA DETAIL VIEW ═══ */}
        {selectedArea && (
          <div>
            <button
              onClick={() => setSelectedArea(null)}
              className="flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-500 mb-4 transition-colors"
            >
              <ArrowLeft size={16} strokeWidth={1.5} />
              {t('back')}
            </button>

            <div className={cn(
              'card-luxury p-5 mb-5 border',
              statusColorMap[selectedArea.status].bg,
              statusColorMap[selectedArea.status].border
            )}>
              <div className="flex items-center gap-3 mb-2">
                <span className={cn('opacity-70', statusColorMap[selectedArea.status].text)}>
                  {iconMap[selectedArea.icon]}
                </span>
                <div>
                  <h2 className="font-display text-xl text-ink-700">{selectedArea.name}</h2>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <div className={cn('w-2 h-2 rounded-full', statusColorMap[selectedArea.status].dot)} />
                    <span className={cn('text-xs font-medium', statusColorMap[selectedArea.status].text)}>
                      {getAreaStatusLabel(selectedArea.status)}
                    </span>
                  </div>
                </div>
              </div>
              <p className="text-sm text-ink-500">{selectedArea.summary}</p>

              {selectedArea.details && selectedArea.details.length > 0 && (
                <div className="mt-3 pt-3 border-t border-black/5 space-y-1">
                  {selectedArea.details.map((detail, i) => (
                    <p key={i} className="text-xs text-ink-500 flex items-center gap-1.5">
                      <span className="w-1 h-1 rounded-full bg-ink-400 flex-shrink-0" />
                      {detail}
                    </p>
                  ))}
                </div>
              )}
            </div>

            {/* Tasks */}
            <h3 className="text-sm font-medium text-ink-500 mb-3">{t('readiness.linkedTasks')}</h3>
            <div className="space-y-2">
              {getAreaTasks(selectedArea.id, inventoryItems, checklistExecutions).map(task => (
                <div key={task.id} className="card-luxury p-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex-shrink-0">{getTaskStatusIcon(task.status)}</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <p className={cn(
                          'text-sm font-medium',
                          task.status === 'completed' ? 'text-ink-400 line-through' : 'text-ink-600'
                        )}>
                          {task.name}
                        </p>
                        <span className={cn(
                          'text-[10px] font-medium px-1.5 py-0.5 rounded-full flex-shrink-0 border',
                          task.status === 'completed' ? 'bg-status-ready-soft text-status-ready border-status-ready-border' :
                          task.status === 'in_progress' ? 'bg-status-progress-soft text-status-progress border-status-progress-border' :
                          task.status === 'overdue' ? 'bg-status-alert-soft text-status-alert border-status-alert-border' :
                          'bg-bone-50 text-ink-400 border-bone-200'
                        )}>
                          {getTaskStatusLabel(task.status)}
                        </span>
                      </div>
                      <p className="text-xs text-ink-400 mt-1">
                        {task.assignee}
                        {task.dueTime && ` — até ${task.dueTime}`}
                      </p>
                      {task.notes && (
                        <p className="text-xs text-ink-500 mt-1 bg-bone-50 rounded-lg px-2 py-1">{task.notes}</p>
                      )}
                      {task.completion !== undefined && task.status !== 'completed' && task.status !== 'pending' && (
                        <div className="mt-2 flex items-center gap-2">
                          <div className="flex-1 h-1.5 bg-bone-100 rounded-full overflow-hidden">
                            <div className="h-full bg-sage-400 rounded-full transition-all" style={{ width: `${task.completion}%` }} />
                          </div>
                          <span className="text-[10px] text-ink-400 font-medium">{task.completion}%</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Status explanation for owners */}
            {selectedArea.status !== 'green' && (
              <div className="mt-4 p-4 bg-status-attention-soft rounded-xl border border-amber-100">
                <div className="flex items-start gap-2">
                  <AlertCircle size={16} strokeWidth={1.5} className="text-status-attention mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-xs font-medium text-status-attention-text">{t('readiness.notReady')}</p>
                    <p className="text-xs text-status-attention mt-0.5">
                      {selectedArea.status === 'yellow'
                        ? t('readiness.yellowMsg')
                        : t('readiness.redMsg')
                      }
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
