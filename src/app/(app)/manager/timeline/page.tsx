'use client'

/**
 * Cronograma — timeline operacional do dia ou semana.
 *
 * Backend: timeline_day (entries do dia) + timeline_week_summary (totais
 * por dia da semana). Migration 081.
 *
 * Mostra checklists, housekeeping, manutenção e preventivas em uma única
 * trilha vertical de horas, com cores por tipo.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ChevronLeft, ChevronRight, Calendar, Clock, CheckCircle2,
  Circle, AlertCircle, ClipboardList, Wrench, Sparkles, BedDouble,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

type Entry = {
  id: string
  type: 'checklist' | 'housekeeping' | 'maintenance' | 'preventive'
  title: string
  time: string
  status: string
  assignee: string
  assignee_id: string | null
  area: string | null
  completion: number
  href: string
}

type DaySummary = {
  date: string
  total: number
  done: number
  overdue: number
}

const TYPE_CONFIG: Record<Entry['type'], { label: string; cls: string; icon: React.ReactNode }> = {
  checklist:    { label: 'Checklist',    cls: 'border-l-sage-500 bg-sage-50/30',     icon: <ClipboardList size={12} strokeWidth={1.5} /> },
  housekeeping: { label: 'Governança',   cls: 'border-l-clay-400 bg-clay-50/30',     icon: <BedDouble size={12} strokeWidth={1.5} /> },
  maintenance:  { label: 'Manutenção',   cls: 'border-l-clay-600 bg-clay-50/40',     icon: <Wrench size={12} strokeWidth={1.5} /> },
  preventive:   { label: 'Preventiva',   cls: 'border-l-ink-500 bg-ink-50/30',       icon: <Sparkles size={12} strokeWidth={1.5} /> },
}

function statusIcon(status: string) {
  if (status === 'completed' || status === 'done' || status === 'resolved')
    return <CheckCircle2 size={14} strokeWidth={1.5} className="text-sage-600" />
  if (status === 'in_progress')
    return <Clock size={14} strokeWidth={1.5} className="text-clay-500 animate-pulse" />
  if (status === 'overdue')
    return <AlertCircle size={14} strokeWidth={1.5} className="text-clay-700" />
  return <Circle size={14} strokeWidth={1.5} className="text-ink-300" />
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    completed: 'Concluído', done: 'Feito', resolved: 'Resolvido',
    in_progress: 'Em andamento', overdue: 'Atrasado',
    open: 'Aberto', pending: 'Pendente', scheduled: 'Agendado',
  }
  return labels[status] ?? status
}

function isDone(status: string): boolean {
  return status === 'completed' || status === 'done' || status === 'resolved'
}

function isOverdue(status: string, time: string): boolean {
  if (status === 'overdue') return true
  if (isDone(status)) return false
  return new Date(time) < new Date()
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function dayOfWeekShort(date: Date): string {
  return date.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '').slice(0, 3)
}

const HOURS = Array.from({ length: 17 }, (_, i) => i + 5) // 5h às 21h

export default function TimelinePage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [view, setView] = useState<'day' | 'week'>('day')
  const [selectedDate, setSelectedDate] = useState<Date>(new Date())
  const [loading, setLoading] = useState(true)
  const [entries, setEntries] = useState<Entry[]>([])
  const [weekSummary, setWeekSummary] = useState<DaySummary[]>([])

  const dateStr = useMemo(() => ymd(selectedDate), [selectedDate])

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    if (view === 'day') {
      const { data, error } = await supabase.rpc('timeline_day', {
        p_property_id: propertyId, p_date: dateStr,
      })
      if (!error) {
        const r = data as { ok: boolean; entries: Entry[] } | null
        setEntries(r?.entries ?? [])
      }
    } else {
      const weekStart = new Date(selectedDate)
      weekStart.setDate(selectedDate.getDate() - selectedDate.getDay())
      const { data, error } = await supabase.rpc('timeline_week_summary', {
        p_property_id: propertyId, p_start_date: ymd(weekStart),
      })
      if (!error) {
        const r = data as { ok: boolean; days: DaySummary[] } | null
        setWeekSummary(r?.days ?? [])
      }
    }
    setLoading(false)
  }, [propertyId, authLoading, currentUser, view, dateStr, selectedDate])

  usePageBootstrap(load, setLoading)

  const counts = useMemo(() => {
    const total = entries.length
    const done = entries.filter(e => isDone(e.status)).length
    const overdue = entries.filter(e => isOverdue(e.status, e.time)).length
    return { total, done, overdue }
  }, [entries])

  const shiftDay = (delta: number) => {
    const next = new Date(selectedDate)
    next.setDate(next.getDate() + delta)
    setSelectedDate(next)
  }

  const groupedByHour = useMemo(() => {
    const map = new Map<number, Entry[]>()
    for (const e of entries) {
      const h = new Date(e.time).getHours()
      const list = map.get(h) || []
      list.push(e)
      map.set(h, list)
    }
    return map
  }, [entries])

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Cronograma" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Cronograma
            </h1>
            <p className="text-sm text-ink-400">
              Tarefas, checklists, governança e manutenção em ordem temporal.
            </p>
          </div>
          <div className="inline-flex items-center bg-bone-100 rounded-xl p-1">
            <button onClick={() => setView('day')}
              className={cn('text-xs px-4 py-1.5 rounded-lg transition-colors',
                view === 'day' ? 'bg-bone-50 text-ink-700' : 'text-ink-500')}>
              Dia
            </button>
            <button onClick={() => setView('week')}
              className={cn('text-xs px-4 py-1.5 rounded-lg transition-colors',
                view === 'week' ? 'bg-bone-50 text-ink-700' : 'text-ink-500')}>
              Semana
            </button>
          </div>
        </div>

        {/* Date navigator */}
        <div className="card-luxury p-3 flex items-center justify-between">
          <button onClick={() => shiftDay(-1)}
            className="p-2 hover:bg-bone-100 rounded-lg text-ink-500">
            <ChevronLeft size={18} strokeWidth={1.5} />
          </button>
          <div className="text-center">
            <div className="text-sm font-medium text-ink-700">
              {selectedDate.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}
            </div>
            {ymd(selectedDate) === ymd(new Date()) && (
              <div className="text-[10px] uppercase tracking-wider text-sage-600 mt-0.5">Hoje</div>
            )}
          </div>
          <button onClick={() => shiftDay(1)}
            className="p-2 hover:bg-bone-100 rounded-lg text-ink-500">
            <ChevronRight size={18} strokeWidth={1.5} />
          </button>
        </div>

        {view === 'day' && (
          <>
            {/* KPIs */}
            <div className="grid grid-cols-3 gap-3">
              <KpiTile label="Total"     value={counts.total} />
              <KpiTile label="Concluídos" value={counts.done} tone="success" />
              <KpiTile label="Atrasados"  value={counts.overdue} tone={counts.overdue > 0 ? 'alert' : 'neutral'} />
            </div>

            {/* Timeline */}
            {loading ? (
              <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
            ) : entries.length === 0 ? (
              <div className="card-luxury p-10 text-center">
                <Calendar size={24} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
                <p className="text-sm text-ink-500">Sem tarefas agendadas para esse dia.</p>
              </div>
            ) : (
              <div className="card-luxury p-5">
                <div className="space-y-3">
                  {HOURS.map(h => {
                    const hourEntries = groupedByHour.get(h) ?? []
                    if (hourEntries.length === 0) return (
                      <div key={h} className="grid grid-cols-[60px_1fr] gap-3 items-start opacity-30">
                        <div className="text-[11px] font-mono text-ink-400 pt-0.5">
                          {String(h).padStart(2, '0')}:00
                        </div>
                        <div className="border-l border-bone-200 pl-3 min-h-[8px]" />
                      </div>
                    )
                    return (
                      <div key={h} className="grid grid-cols-[60px_1fr] gap-3 items-start">
                        <div className="text-[11px] font-mono text-ink-500 font-medium pt-1">
                          {String(h).padStart(2, '0')}:00
                        </div>
                        <div className="space-y-2">
                          {hourEntries.map(e => <EntryCard key={e.id} entry={e} />)}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {view === 'week' && (
          <div className="grid grid-cols-7 gap-2">
            {weekSummary.map(d => {
              const date = new Date(d.date + 'T12:00:00')
              const isToday = ymd(date) === ymd(new Date())
              const isSelected = ymd(date) === ymd(selectedDate)
              return (
                <button key={d.date}
                  onClick={() => { setSelectedDate(date); setView('day') }}
                  className={cn(
                    'card-luxury p-3 text-left transition-colors',
                    isSelected && 'border-ink-700',
                    isToday && !isSelected && 'border-sage-400'
                  )}>
                  <div className="text-[10px] uppercase tracking-wider text-ink-400">
                    {dayOfWeekShort(date)}
                  </div>
                  <div className="font-display text-2xl text-ink-700 mt-1">
                    {date.getDate()}
                  </div>
                  <div className="mt-2 text-[10px] space-y-0.5">
                    <div className="text-ink-500">{d.total} total</div>
                    {d.done > 0 && <div className="text-sage-600">{d.done} concluídos</div>}
                    {d.overdue > 0 && <div className="text-clay-700">{d.overdue} atrasado{d.overdue === 1 ? '' : 's'}</div>}
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function KpiTile({
  label, value, tone,
}: { label: string; value: number; tone?: 'success' | 'alert' | 'neutral' }) {
  const cls = tone === 'success' ? 'text-sage-600' :
              tone === 'alert' ? 'text-clay-700' :
              'text-ink-700'
  return (
    <div className="card-luxury p-4 text-center">
      <div className="text-[11px] uppercase tracking-wider text-ink-400">{label}</div>
      <div className={cn('font-display text-3xl mt-1', cls)}>{value}</div>
    </div>
  )
}

function EntryCard({ entry }: { entry: Entry }) {
  const cfg = TYPE_CONFIG[entry.type]
  const time = new Date(entry.time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const overdue = isOverdue(entry.status, entry.time)

  return (
    <Link href={entry.href}
      className={cn(
        'card-luxury p-3 border-l-4 hover:border-r-2 hover:border-r-ink-400 transition-colors block',
        cfg.cls,
        overdue && 'border-r-2 border-r-clay-500'
      )}>
      <div className="flex items-start gap-3">
        <span className="mt-1 flex-shrink-0">{statusIcon(entry.status)}</span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className="text-sm font-medium text-ink-700 truncate">{entry.title}</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-bone-100 text-ink-500 inline-flex items-center gap-1">
              {cfg.icon}{cfg.label}
            </span>
            {overdue && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-clay-100 text-clay-700 inline-flex items-center gap-1">
                <AlertCircle size={9} strokeWidth={1.5} /> atrasado
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-[11px] text-ink-500 flex-wrap">
            <span className="font-mono">{time}</span>
            <span>·</span>
            <span>{entry.assignee}</span>
            {entry.area && <><span>·</span><span>{entry.area}</span></>}
            <span>·</span>
            <span>{statusLabel(entry.status)}</span>
            {entry.completion > 0 && entry.completion < 100 && (
              <>
                <span>·</span>
                <span className="text-clay-500">{entry.completion}%</span>
              </>
            )}
          </div>
        </div>
      </div>
    </Link>
  )
}
