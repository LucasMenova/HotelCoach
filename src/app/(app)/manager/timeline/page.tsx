'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { formatTime, getStaffRoleLabel, cn } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import {
  ChevronLeft, ChevronRight, Calendar, Clock, CheckCircle2,
  Circle, AlertCircle, User, ClipboardList, Wrench, Filter
} from 'lucide-react'

type ViewMode = 'day' | 'week'

interface TimelineEntry {
  id: string
  title: string
  type: 'checklist' | 'maintenance' | 'preventive'
  time: Date
  endTime?: Date
  status: string
  assignee: string
  assigneeId: string
  area: string
  completion?: number
  href: string
}

const statusIcon = (status: string) => {
  switch (status) {
    case 'completed': return <CheckCircle2 size={14} strokeWidth={1.5} className="text-green-500" />
    case 'in_progress': return <Clock size={14} strokeWidth={1.5} className="text-status-progress-dot animate-pulse" />
    case 'overdue': return <AlertCircle size={14} strokeWidth={1.5} className="text-status-alert-dot" />
    case 'open': return <AlertCircle size={14} strokeWidth={1.5} className="text-clay-300" />
    default: return <Circle size={14} strokeWidth={1.5} className="text-ink-300" />
  }
}

const typeIcon = (type: string) => {
  switch (type) {
    case 'checklist': return <ClipboardList size={12} strokeWidth={1.5} />
    case 'maintenance': return <Wrench size={12} strokeWidth={1.5} />
    case 'preventive': return <Calendar size={12} strokeWidth={1.5} />
    default: return <Circle size={12} strokeWidth={1.5} />
  }
}

const typeColor: Record<string, string> = {
  checklist: 'border-l-sage-500 bg-sage-50/30',
  maintenance: 'border-l-amber-500 bg-status-attention-soft/30',
  preventive: 'border-l-blue-500 bg-status-progress-soft/30',
}

const hours = Array.from({ length: 15 }, (_, i) => i + 6) // 6:00 to 20:00

function getDayNum(date: Date): number { return date.getDate() }

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

export default function TimelinePage() {
  const { checklists, tickets, staff: staffMembers, preventiveMaintenance } = useData()
  const { t } = useTheme()
  const { toLocaleDate } = useLocalizedFormatters()
  const getDayName = (date: Date) => toLocaleDate(date, { weekday: 'short' }).replace('.', '')
  const [viewMode, setViewMode] = useState<ViewMode>('day')
  const [currentDate, setCurrentDate] = useState(new Date())
  const [staffFilter, setStaffFilter] = useState<string>('all')
  const [showFilters, setShowFilters] = useState(false)

  // Build timeline entries
  const allEntries = useMemo<TimelineEntry[]>(() => {
    const entries: TimelineEntry[] = []

    // Checklists
    checklists.forEach(c => {
      entries.push({
        id: c.id, title: c.templateName, type: 'checklist',
        time: c.dueDate, status: c.status, assignee: c.assignedToName,
        assigneeId: c.assignedTo, area: c.area, completion: c.completionPercentage,
        href: `/manager/checklists/${c.id}`,
      })
    })

    // Maintenance tickets
    tickets.filter(t => t.status !== 'resolved').forEach(t => {
      entries.push({
        id: t.id, title: t.title, type: 'maintenance',
        time: t.createdAt, status: t.status, assignee: t.reportedByName,
        assigneeId: t.reportedBy, area: t.area,
        href: `/manager/maintenance/${t.id}`,
      })
    })

    // Preventive maintenance (upcoming)
    preventiveMaintenance.forEach(pm => {
      const daysUntil = Math.ceil((new Date(pm.nextDue).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      if (daysUntil <= 14) {
        entries.push({
          id: pm.id, title: pm.name, type: 'preventive',
          time: new Date(pm.nextDue), status: daysUntil < 0 ? 'overdue' : 'pending',
          assignee: pm.supplierName || 'A definir', assigneeId: '',
          area: pm.area, href: '/manager/maintenance',
        })
      }
    })

    return entries
  }, [checklists, tickets])

  // Filter
  const filteredEntries = staffFilter === 'all'
    ? allEntries
    : allEntries.filter(e => e.assigneeId === staffFilter)

  // Navigation
  const goToday = () => setCurrentDate(new Date())
  const goPrev = () => {
    const d = new Date(currentDate)
    d.setDate(d.getDate() - (viewMode === 'week' ? 7 : 1))
    setCurrentDate(d)
  }
  const goNext = () => {
    const d = new Date(currentDate)
    d.setDate(d.getDate() + (viewMode === 'week' ? 7 : 1))
    setCurrentDate(d)
  }

  // Week days
  const weekDays = useMemo(() => {
    const start = new Date(currentDate)
    start.setDate(start.getDate() - start.getDay()) // Sunday
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start)
      d.setDate(d.getDate() + i)
      return d
    })
  }, [currentDate])

  // Entries for current view
  const getEntriesForDay = (date: Date) =>
    filteredEntries.filter(e => isSameDay(new Date(e.time), date))
      .sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime())

  const todayEntries = getEntriesForDay(currentDate)
  const isToday = isSameDay(currentDate, new Date())

  // Stats
  const dayStats = (entries: TimelineEntry[]) => ({
    total: entries.length,
    done: entries.filter(e => e.status === 'completed').length,
    overdue: entries.filter(e => e.status === 'overdue').length,
  })

  const activeStaff = Array.from(new Set(allEntries.map(e => e.assigneeId).filter(Boolean)))

  return (
    <div className="page-enter">
      <Header title={t('timeline.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">

        {/* Header */}
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('timeline.title')}</h1>
            <p className="text-sm text-ink-400">{t('timeline.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setShowFilters(!showFilters)} className={cn('p-2 rounded-lg border transition-colors', showFilters ? 'bg-sage-50 border-sage-300 text-sage-700' : 'border-bone-200 text-ink-400 hover:border-ink-300')}>
              <Filter size={16} strokeWidth={1.5} />
            </button>
            <div className="flex bg-bone-100 rounded-lg p-0.5">
              <button onClick={() => setViewMode('day')} className={cn('px-3 py-1.5 rounded-md text-xs font-medium transition-all', viewMode === 'day' ? 'bg-white text-ink-600 shadow-sm' : 'text-ink-400')}>{t('timeline.day')}</button>
              <button onClick={() => setViewMode('week')} className={cn('px-3 py-1.5 rounded-md text-xs font-medium transition-all', viewMode === 'week' ? 'bg-white text-ink-600 shadow-sm' : 'text-ink-400')}>{t('timeline.week')}</button>
            </div>
          </div>
        </div>

        {/* Staff filter */}
        {showFilters && (
          <div className="card-luxury p-4 mb-4">
            <p className="text-xs text-ink-400 uppercase tracking-wide mb-2">{t('timeline.filterByStaff')}</p>
            <div className="flex flex-wrap gap-1.5">
              <button onClick={() => setStaffFilter('all')} className={cn('text-xs px-2.5 py-1.5 rounded-lg border transition-all', staffFilter === 'all' ? 'bg-sage-500 text-white border-sage-500' : 'bg-white text-ink-500 border-bone-200')}>
                {t('all')}
              </button>
              {activeStaff.map(id => {
                const s = staffMembers.find(m => m.id === id)
                return s ? (
                  <button key={id} onClick={() => setStaffFilter(id)} className={cn('text-xs px-2.5 py-1.5 rounded-lg border transition-all flex items-center gap-1', staffFilter === id ? 'bg-sage-500 text-white border-sage-500' : 'bg-white text-ink-500 border-bone-200')}>
                    <User size={10} strokeWidth={1.5} /> {s.name.split(' ')[0]}
                  </button>
                ) : null
              })}
            </div>
          </div>
        )}

        {/* Date navigation */}
        <div className="card-luxury p-3 mb-5 flex items-center justify-between">
          <button onClick={goPrev} className="p-1.5 hover:bg-bone-50 rounded-lg"><ChevronLeft size={18} strokeWidth={1.5} className="text-ink-400" /></button>
          <div className="flex items-center gap-3">
            <h2 className="font-display text-base text-ink-600">
              {viewMode === 'day'
                ? toLocaleDate(currentDate, { weekday: 'long', day: 'numeric', month: 'long' })
                : `${weekDays[0].getDate()} — ${weekDays[6].getDate()} de ${toLocaleDate(weekDays[0], { month: 'long' })}`
              }
            </h2>
            {!isToday && (
              <button onClick={goToday} className="text-[10px] text-sage-600 bg-sage-50 border border-sage-200 px-2 py-0.5 rounded-full hover:bg-sage-100">{t('today')}</button>
            )}
          </div>
          <button onClick={goNext} className="p-1.5 hover:bg-bone-50 rounded-lg"><ChevronRight size={18} strokeWidth={1.5} className="text-ink-400" /></button>
        </div>

        {/* ═══ DAY VIEW ═══ */}
        {viewMode === 'day' && (
          <div>
            {/* Day stats */}
            {(() => {
              const s = dayStats(todayEntries)
              return (
                <div className="grid grid-cols-3 gap-3 mb-5">
                  <div className="card-luxury p-3 text-center">
                    <p className="font-display text-xl text-ink-700">{s.total}</p>
                    <p className="text-[10px] text-ink-400 uppercase">{t('timeline.total')}</p>
                  </div>
                  <div className="card-luxury p-3 text-center">
                    <p className="font-display text-xl text-status-ready-text">{s.done}</p>
                    <p className="text-[10px] text-ink-400 uppercase">{t('timeline.completed')}</p>
                  </div>
                  <div className="card-luxury p-3 text-center">
                    <p className="font-display text-xl text-status-alert-text">{s.overdue}</p>
                    <p className="text-[10px] text-ink-400 uppercase">{t('timeline.overdue')}</p>
                  </div>
                </div>
              )
            })()}

            {/* Timeline */}
            <div className="relative">
              {hours.map(hour => {
                const hourEntries = todayEntries.filter(e => new Date(e.time).getHours() === hour)
                const hasEntries = hourEntries.length > 0
                const isNowHour = isToday && new Date().getHours() === hour

                return (
                  <div key={hour} className="flex gap-3 min-h-[56px]">
                    {/* Hour label */}
                    <div className="w-12 flex-shrink-0 text-right pt-0.5">
                      <span className={cn('text-xs font-mono', isNowHour ? 'text-sage-600 font-bold' : 'text-ink-300')}>{String(hour).padStart(2, '0')}:00</span>
                    </div>

                    {/* Line */}
                    <div className="flex flex-col items-center flex-shrink-0">
                      <div className={cn('w-2 h-2 rounded-full mt-1.5', isNowHour ? 'bg-sage-500' : hasEntries ? 'bg-ink-300' : 'bg-bone-200')} />
                      <div className={cn('w-px flex-1', isNowHour ? 'bg-sage-300' : 'bg-bone-200')} />
                    </div>

                    {/* Entries */}
                    <div className="flex-1 pb-2 space-y-1.5">
                      {hourEntries.map(entry => (
                        <Link key={entry.id} href={entry.href}
                          className={cn('block card-luxury p-3 border-l-[3px] hover:shadow-luxury-md transition-all', typeColor[entry.type])}>
                          <div className="flex items-start gap-2">
                            {statusIcon(entry.status)}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="text-sm font-medium text-ink-600">{entry.title}</p>
                                <span className="text-[10px] text-ink-300 bg-bone-50 border border-bone-200 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                                  {typeIcon(entry.type)} {entry.type === 'checklist' ? t('timeline.checklist') : entry.type === 'maintenance' ? t('timeline.ticket') : t('timeline.preventive')}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 mt-1 text-[10px] text-ink-400">
                                <span className="flex items-center gap-0.5"><Clock size={9} strokeWidth={1.5} /> {formatTime(entry.time)}</span>
                                <span className="flex items-center gap-0.5"><User size={9} strokeWidth={1.5} /> {entry.assignee}</span>
                                <span>{entry.area}</span>
                              </div>
                              {entry.completion !== undefined && entry.status !== 'completed' && entry.status !== 'pending' && (
                                <div className="flex items-center gap-2 mt-1.5">
                                  <div className="flex-1 h-1 bg-bone-100 rounded-full overflow-hidden">
                                    <div className="h-full bg-sage-400 rounded-full" style={{ width: `${entry.completion}%` }} />
                                  </div>
                                  <span className="text-[10px] text-ink-400">{entry.completion}%</span>
                                </div>
                              )}
                            </div>
                          </div>
                        </Link>
                      ))}
                      {!hasEntries && isNowHour && (
                        <div className="py-1 px-2">
                          <div className="h-px bg-sage-400 relative">
                            <span className="absolute -top-2.5 left-0 text-[10px] text-sage-500 bg-surface px-1">{t('timeline.now')}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* ═══ WEEK VIEW ═══ */}
        {viewMode === 'week' && (
          <div className="grid grid-cols-7 gap-2">
            {weekDays.map(day => {
              const dayEntries = getEntriesForDay(day)
              const isSelectedDay = isSameDay(day, new Date())

              return (
                <div key={day.toISOString()} className="min-h-[200px]">
                  {/* Day header */}
                  <button onClick={() => { setCurrentDate(day); setViewMode('day') }}
                    className={cn('w-full text-center p-2 rounded-xl mb-2 transition-colors',
                      isSelectedDay ? 'bg-sage-500 text-white' : 'bg-bone-50 hover:bg-bone-100')}>
                    <p className={cn('text-[10px] uppercase', isSelectedDay ? 'text-white/80' : 'text-ink-400')}>{getDayName(day)}</p>
                    <p className={cn('text-lg font-display', isSelectedDay ? 'text-white' : 'text-ink-600')}>{getDayNum(day)}</p>
                    {dayEntries.length > 0 && (
                      <p className={cn('text-[10px]', isSelectedDay ? 'text-white/70' : 'text-ink-300')}>{dayEntries.length} {dayEntries.length > 1 ? t('items') : t('item')}</p>
                    )}
                  </button>

                  {/* Day entries */}
                  <div className="space-y-1">
                    {dayEntries.slice(0, 4).map(entry => (
                      <Link key={entry.id} href={entry.href}
                        className={cn('block p-1.5 rounded-lg border-l-2 text-left hover:shadow-sm transition-all', typeColor[entry.type])}>
                        <div className="flex items-center gap-1">
                          {statusIcon(entry.status)}
                          <p className="text-[10px] text-ink-600 truncate font-medium">{entry.title}</p>
                        </div>
                        <p className="text-[10px] text-ink-400 mt-0.5 truncate">{formatTime(entry.time)} · {entry.assignee.split(' ')[0]}</p>
                      </Link>
                    ))}
                    {dayEntries.length > 4 && (
                      <button onClick={() => { setCurrentDate(day); setViewMode('day') }}
                        className="text-[10px] text-sage-600 hover:text-sage-700 font-medium px-1.5">
                        +{dayEntries.length - 4} {t('timeline.more')}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
