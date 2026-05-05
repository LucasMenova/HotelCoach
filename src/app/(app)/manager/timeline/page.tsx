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
import { cn, getBcpLocaleNow } from '@/lib/utils'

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
  by_type?: {
    checklist: number
    housekeeping: number
    maintenance: number
    preventive: number
  }
  peak_hour?: number | null
  active_hours?: number[]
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
  return date.toLocaleDateString(getBcpLocaleNow(), { weekday: 'short' }).replace('.', '').slice(0, 3)
}

const HOURS = Array.from({ length: 17 }, (_, i) => i + 5) // 5h às 21h

export default function TimelinePage() {
  const { t, tt } = useTheme()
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
    if (!propertyId) return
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
  }, [propertyId, view, dateStr, selectedDate])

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
      <Header title={tt('nav.timeline', 'Cronograma')} />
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
              {selectedDate.toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'long' })}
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

        {view === 'week' && <WeekView
          weekSummary={weekSummary}
          loading={loading}
          selectedDate={selectedDate}
          onPickDate={(date) => { setSelectedDate(date); setView('day') }}
        />}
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

// ─────────────────────────────────────────────────────────────────
// WeekView — cards ricos por dia com breakdown + progress + heatmap
// ─────────────────────────────────────────────────────────────────

function WeekView({
  weekSummary, loading, selectedDate, onPickDate,
}: {
  weekSummary: DaySummary[]
  loading: boolean
  selectedDate: Date
  onPickDate: (d: Date) => void
}) {
  const todayStr = ymd(new Date())

  const totals = useMemo(() => {
    const sum = { total: 0, done: 0, overdue: 0,
      checklist: 0, housekeeping: 0, maintenance: 0, preventive: 0 }
    for (const d of weekSummary) {
      sum.total    += d.total
      sum.done     += d.done
      sum.overdue  += d.overdue
      if (d.by_type) {
        sum.checklist    += d.by_type.checklist ?? 0
        sum.housekeeping += d.by_type.housekeeping ?? 0
        sum.maintenance  += d.by_type.maintenance ?? 0
        sum.preventive   += d.by_type.preventive ?? 0
      }
    }
    return sum
  }, [weekSummary])

  const completion = totals.total > 0 ? Math.round((totals.done / totals.total) * 100) : 0

  if (loading) {
    return (
      <div className="card-luxury p-10 text-center text-sm text-ink-400">
        Carregando…
      </div>
    )
  }

  const weekRange = (() => {
    if (weekSummary.length === 0) return ''
    const start = new Date(weekSummary[0].date + 'T12:00:00')
    const end = new Date(weekSummary[weekSummary.length - 1].date + 'T12:00:00')
    const startStr = start.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })
    const endStr = end.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' })
    return `${startStr} — ${endStr}`
  })()

  return (
    <div className="space-y-5">
      {/* KPIs globais da semana */}
      <div className="card-luxury p-5 animate-fade-in">
        <div className="flex items-end justify-between flex-wrap gap-3 mb-4">
          <div>
            <div className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium">
              Resumo da semana · {weekRange}
            </div>
            <div className="font-display text-3xl text-ink-700 mt-1 tabular-nums">
              {totals.done}<span className="text-ink-400">/{totals.total}</span>
              <span className="text-[12px] text-ink-400 font-sans ml-2 normal-case tracking-normal">
                concluídos · {completion}%
              </span>
            </div>
          </div>
          {totals.overdue > 0 && (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-clay-50 border border-clay-200 text-[11px] text-clay-700">
              <AlertCircle size={12} strokeWidth={1.5} />
              <span className="tabular-nums font-medium">{totals.overdue} atrasado{totals.overdue === 1 ? '' : 's'}</span>
            </div>
          )}
        </div>

        {/* Progress bar global */}
        <div className="h-2 bg-bone-100 rounded-full overflow-hidden mb-3">
          <div
            className="h-full bg-sage-500 transition-all duration-700"
            style={{ width: `${completion}%` }}
          />
        </div>

        {/* Breakdown por tipo */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <TypePill icon={<ClipboardList size={12} strokeWidth={1.5} />} label="Checklist"   count={totals.checklist}    cls="bg-sage-50 text-sage-700 border-sage-200" />
          <TypePill icon={<BedDouble size={12} strokeWidth={1.5} />}      label="Governança"  count={totals.housekeeping} cls="bg-clay-50 text-clay-700 border-clay-200" />
          <TypePill icon={<Wrench size={12} strokeWidth={1.5} />}         label="Manutenção"  count={totals.maintenance}  cls="bg-clay-100 text-clay-800 border-clay-300" />
          <TypePill icon={<Sparkles size={12} strokeWidth={1.5} />}       label="Preventiva"  count={totals.preventive}   cls="bg-bone-100 text-ink-600 border-bone-300" />
        </div>
      </div>

      {/* 7 day cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 stagger-in">
        {weekSummary.map(d => {
          const date = new Date(d.date + 'T12:00:00')
          const isToday = ymd(date) === todayStr
          const isSelected = ymd(date) === ymd(selectedDate)
          const dayCompletion = d.total > 0 ? (d.done / d.total) * 100 : 0
          return (
            <button
              key={d.date}
              onClick={() => onPickDate(date)}
              className={cn(
                'card-luxury p-4 text-left transition-all hover-lift tap-press group cursor-pointer',
                isToday && 'border-clay-400 ring-1 ring-clay-400/30',
                isSelected && !isToday && 'border-ink-500',
                d.total === 0 && 'opacity-70 hover:opacity-100',
              )}
            >
              {/* Header: dia + número */}
              <div className="flex items-baseline justify-between mb-3">
                <div className={cn(
                  'text-[10px] uppercase tracking-[0.14em] font-medium',
                  isToday ? 'text-clay-700' : 'text-ink-500'
                )}>
                  {dayOfWeekShort(date)}
                </div>
                {isToday && (
                  <span className="text-[9px] uppercase tracking-wider text-clay-700 font-semibold">
                    Hoje
                  </span>
                )}
              </div>
              <div className={cn(
                'font-display text-3xl tabular-nums leading-none',
                isToday ? 'text-clay-700' : 'text-ink-700',
              )}>
                {date.getDate()}
                <span className="text-[12px] text-ink-400 font-sans ml-1.5 align-middle">
                  {date.toLocaleDateString(getBcpLocaleNow(), { month: 'short' }).replace('.', '')}
                </span>
              </div>

              {/* Mini-heatmap horas */}
              <div className="mt-3 mb-3">
                <HourTrack activeHours={d.active_hours ?? []} peakHour={d.peak_hour ?? null} />
              </div>

              {/* Progress + número */}
              {d.total > 0 ? (
                <>
                  <div className="flex items-center justify-between text-[11px] mb-1.5">
                    <span className="text-ink-700 tabular-nums font-medium">
                      {d.done}<span className="text-ink-400">/{d.total}</span>
                    </span>
                    <span className="text-ink-400 tabular-nums">{Math.round(dayCompletion)}%</span>
                  </div>
                  <div className="h-1 bg-bone-100 rounded-full overflow-hidden">
                    <div
                      className={cn(
                        'h-full transition-all duration-500',
                        d.overdue > 0 && d.done === 0 ? 'bg-clay-400'
                          : dayCompletion === 100 ? 'bg-sage-500'
                          : 'bg-sage-300',
                      )}
                      style={{ width: `${dayCompletion}%` }}
                    />
                  </div>

                  {/* Tipo dots */}
                  {d.by_type && (
                    <div className="flex items-center gap-1 mt-2.5 flex-wrap">
                      {d.by_type.checklist > 0 && (
                        <TinyBadge dotCls="bg-sage-500" count={d.by_type.checklist} title="Checklists" />
                      )}
                      {d.by_type.housekeeping > 0 && (
                        <TinyBadge dotCls="bg-clay-400" count={d.by_type.housekeeping} title="Governança" />
                      )}
                      {d.by_type.maintenance > 0 && (
                        <TinyBadge dotCls="bg-clay-700" count={d.by_type.maintenance} title="Manutenção" />
                      )}
                      {d.by_type.preventive > 0 && (
                        <TinyBadge dotCls="bg-ink-500" count={d.by_type.preventive} title="Preventiva" />
                      )}
                    </div>
                  )}

                  {d.overdue > 0 && (
                    <div className="mt-2 text-[10px] text-clay-700 inline-flex items-center gap-1">
                      <AlertCircle size={10} strokeWidth={1.5} />
                      {d.overdue} atrasado{d.overdue === 1 ? '' : 's'}
                    </div>
                  )}
                </>
              ) : (
                <div className="mt-3 text-[10px] text-ink-400 italic">
                  Sem agenda.
                </div>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function TypePill({
  icon, label, count, cls,
}: { icon: React.ReactNode; label: string; count: number; cls: string }) {
  return (
    <div className={cn(
      'inline-flex items-center justify-between gap-2 px-3 py-2 rounded-lg border',
      count === 0 ? 'opacity-50 bg-bone-50 border-bone-200 text-ink-400' : cls,
    )}>
      <span className="inline-flex items-center gap-1.5">
        {icon}
        <span className="text-[11px] font-medium">{label}</span>
      </span>
      <span className="text-[12px] tabular-nums font-semibold">{count}</span>
    </div>
  )
}

function TinyBadge({
  dotCls, count, title,
}: { dotCls: string; count: number; title: string }) {
  return (
    <span
      title={`${title} · ${count}`}
      className="inline-flex items-center gap-0.5 text-[10px] text-ink-500 tabular-nums px-1.5 py-0.5 rounded-full bg-bone-100"
    >
      <span className={cn('w-1.5 h-1.5 rounded-full', dotCls)} />
      {count}
    </span>
  )
}

function HourTrack({
  activeHours, peakHour,
}: { activeHours: number[]; peakHour: number | null }) {
  // 24 segmentos representando 0-23h. Cinza claro se idle, sage se ativo,
  // peakHour com cor mais forte. Track baixo (3px) editorial.
  const set = new Set(activeHours)
  return (
    <div className="flex h-1.5 gap-px rounded-full overflow-hidden bg-bone-100">
      {Array.from({ length: 24 }, (_, h) => {
        const active = set.has(h)
        const peak = h === peakHour
        return (
          <div
            key={h}
            className={cn(
              'flex-1 transition-colors',
              peak ? 'bg-sage-700' : active ? 'bg-sage-300' : 'bg-transparent',
            )}
            title={`${String(h).padStart(2, '0')}h${active ? ' · ativo' : ''}`}
          />
        )
      })}
    </div>
  )
}

function EntryCard({ entry }: { entry: Entry }) {
  const cfg = TYPE_CONFIG[entry.type]
  const time = new Date(entry.time).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })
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
