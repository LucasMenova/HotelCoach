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
import { Reveal, CountUp } from '@/components/fx/Motion'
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

// Cor por tipo — régua lateral + chip (paleta Möbius)
const TYPE_CONFIG: Record<Entry['type'], { label: string; bar: string; chip: string; icon: React.ReactNode }> = {
  checklist:    { label: 'Checklist',  bar: 'bg-sage-500',  chip: 'bg-sage-500/[0.08] text-sage-600 border-sage-500/20', icon: <ClipboardList size={12} strokeWidth={1.5} /> },
  housekeeping: { label: 'Governança', bar: 'bg-sage-300',  chip: 'bg-sage-300/[0.18] text-sage-600 border-sage-300/40', icon: <BedDouble size={12} strokeWidth={1.5} /> },
  maintenance:  { label: 'Manutenção', bar: 'bg-clay-400',  chip: 'bg-clay-50 text-clay-600 border-clay-200',            icon: <Wrench size={12} strokeWidth={1.5} /> },
  preventive:   { label: 'Preventiva', bar: 'bg-ink-300',   chip: 'bg-bone-100 text-ink-500 border-bone-300',            icon: <Sparkles size={12} strokeWidth={1.5} /> },
}

function statusIcon(status: string) {
  if (status === 'completed' || status === 'done' || status === 'resolved')
    return <CheckCircle2 size={14} strokeWidth={1.5} className="text-sage-600" />
  if (status === 'in_progress')
    return <Clock size={14} strokeWidth={1.5} className="text-clay-600 animate-pulse" />
  if (status === 'overdue')
    return <AlertCircle size={14} strokeWidth={1.5} className="text-status-alert-text" />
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
    try {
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
    } finally {
      setLoading(false)
    }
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
    <div className="min-h-screen">
      <Header title={tt('nav.timeline', 'Cronograma')} />
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6 md:px-10 lg:px-16 py-6 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <p className="kicker">Operação em ordem temporal</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-mh-display-l mt-2">
              Cronograma
            </h1>
            <p className="text-sm text-ink-400 mt-2">
              Checklists, governança e manutenção numa só trilha.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-full glass-subtle" role="tablist">
            {([['day', 'Dia'], ['week', 'Semana']] as const).map(([v, label]) => (
              <button key={v} onClick={() => setView(v)} role="tab" aria-selected={view === v}
                className={cn('text-xs px-4 py-1.5 rounded-full transition-colors duration-mh-fast ease-mh',
                  view === v ? 'mh-nav-pill text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700')}>
                {label}
              </button>
            ))}
          </div>
        </Reveal>

        {/* Date navigator */}
        <div className="glass-subtle rounded-full p-1.5 flex items-center justify-between">
          <button onClick={() => shiftDay(-1)} aria-label="Dia anterior"
            className="p-2 rounded-full hover:bg-sage-500/[0.08] text-ink-500 hover:text-ink-700 transition-colors duration-mh-fast tap-press">
            <ChevronLeft size={18} strokeWidth={1.5} />
          </button>
          <div className="text-center">
            <div className="font-display text-[17px] text-ink-700">
              {selectedDate.toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'long' })}
            </div>
            {ymd(selectedDate) === ymd(new Date()) && (
              <div className="kicker !text-[9.5px] !text-clay-600 mt-0.5">Hoje</div>
            )}
          </div>
          <button onClick={() => shiftDay(1)} aria-label="Próximo dia"
            className="p-2 rounded-full hover:bg-sage-500/[0.08] text-ink-500 hover:text-ink-700 transition-colors duration-mh-fast tap-press">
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
              <div className="card-luxury p-5 space-y-3" aria-busy="true">
                <span className="sr-only">Carregando…</span>
                {[0, 1, 2, 3].map(i => (
                  <div key={i} className="grid grid-cols-[60px_1fr] gap-3 items-center">
                    <div className="h-3 w-10 rounded-full skeleton-shimmer bg-bone-200" />
                    <div className="h-14 rounded-[14px] skeleton-shimmer bg-bone-200" />
                  </div>
                ))}
              </div>
            ) : entries.length === 0 ? (
              <div className="card-luxury px-6 py-12 text-center">
                <Calendar size={22} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
                <p className="font-display text-[19px] text-ink-500">Sem tarefas agendadas.</p>
              </div>
            ) : (
              <div className="card-luxury p-4 sm:p-5">
                <div className="space-y-3">
                  {HOURS.map(h => {
                    const hourEntries = groupedByHour.get(h) ?? []
                    const isNowHour = ymd(selectedDate) === ymd(new Date()) && h === new Date().getHours()
                    if (hourEntries.length === 0) return (
                      <div key={h} className={cn('relative grid grid-cols-[60px_1fr] gap-3 items-start', !isNowHour && 'opacity-40')}>
                        <div className={cn('text-[11px] font-mono pt-0.5 tabular-nums', isNowHour ? 'text-clay-600 font-semibold' : 'text-ink-400')}>
                          {String(h).padStart(2, '0')}:00
                        </div>
                        <div className={cn('border-l pl-3 min-h-[8px]', isNowHour ? 'border-clay-400' : 'border-bone-200')}>
                          {isNowHour && <div className="h-px bg-clay-400 mt-2" aria-hidden />}
                        </div>
                      </div>
                    )
                    return (
                      <div key={h} className="relative grid grid-cols-[60px_1fr] gap-3 items-start">
                        <div className={cn('text-[11px] font-mono font-medium pt-1 tabular-nums', isNowHour ? 'text-clay-600' : 'text-ink-500')}>
                          {String(h).padStart(2, '0')}:00
                          {isNowHour && <span className="block w-1.5 h-1.5 rounded-full bg-clay-400 mt-1.5 shadow-[0_0_0_3px_rgba(217,98,28,0.18)]" aria-hidden />}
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
              tone === 'alert' ? 'text-status-alert-text' :
              'text-ink-700'
  return (
    <div className="card-luxury p-4 text-center">
      <div className="kicker !text-[10.5px]">{label}</div>
      <div className={cn('font-display text-[34px] leading-none tracking-[-0.02em] tabular-nums mt-2', cls)}>
        <CountUp value={value} />
      </div>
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
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3" aria-busy="true">
        <span className="sr-only">Carregando…</span>
        {Array.from({ length: 7 }).map((_, i) => <div key={i} className="h-44 rounded-[20px] skeleton-shimmer bg-bone-200" />)}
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
      <div className="card-luxury p-5">
        <div className="flex items-end justify-between flex-wrap gap-3 mb-4">
          <div>
            <div className="kicker">
              Resumo da semana · {weekRange}
            </div>
            <div className="font-display text-[34px] leading-none text-ink-700 mt-2 tabular-nums tracking-[-0.02em]">
              <CountUp value={totals.done} /><span className="text-ink-300">/{totals.total}</span>
              <span className="text-[12px] text-ink-400 font-sans ml-2 normal-case tracking-normal">
                concluídos · {completion}%
              </span>
            </div>
          </div>
          {totals.overdue > 0 && (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-clay-50 border border-clay-200 text-[11px] text-clay-600">
              <AlertCircle size={12} strokeWidth={1.5} />
              <span className="tabular-nums font-medium">{totals.overdue} atrasado{totals.overdue === 1 ? '' : 's'}</span>
            </div>
          )}
        </div>

        {/* Progress bar global */}
        <div className="h-2 bg-bone-200 rounded-full overflow-hidden mb-4">
          <div
            className="h-full rounded-full bg-gradient-to-r from-sage-400 to-sage-500 transition-[width] duration-mh-slow ease-mh"
            style={{ width: `${completion}%` }}
          />
        </div>

        {/* Breakdown por tipo */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <TypePill icon={<ClipboardList size={12} strokeWidth={1.5} />} label="Checklist"   count={totals.checklist}    cls={TYPE_CONFIG.checklist.chip} />
          <TypePill icon={<BedDouble size={12} strokeWidth={1.5} />}      label="Governança"  count={totals.housekeeping} cls={TYPE_CONFIG.housekeeping.chip} />
          <TypePill icon={<Wrench size={12} strokeWidth={1.5} />}         label="Manutenção"  count={totals.maintenance}  cls={TYPE_CONFIG.maintenance.chip} />
          <TypePill icon={<Sparkles size={12} strokeWidth={1.5} />}       label="Preventiva"  count={totals.preventive}   cls={TYPE_CONFIG.preventive.chip} />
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
                'card-luxury p-4 text-left overflow-hidden hover-lift tap-press group cursor-pointer',
                isToday && 'border-clay-400/60',
                isSelected && !isToday && 'border-sage-400/60',
                d.total === 0 && 'opacity-70 hover:opacity-100',
              )}
            >
              {isToday && <span className="absolute top-0 left-4 right-4 h-[2px] rounded-full bg-clay-400" aria-hidden />}
              {/* Header: dia + número */}
              <div className="flex items-baseline justify-between mb-3">
                <div className={cn(
                  'kicker !text-[10px]',
                  isToday && '!text-clay-600'
                )}>
                  {dayOfWeekShort(date)}
                </div>
                {isToday && (
                  <span className="kicker !text-[9px] !text-clay-600">
                    Hoje
                  </span>
                )}
              </div>
              <div className={cn(
                'font-display text-[32px] tabular-nums leading-none tracking-[-0.02em]',
                isToday ? 'text-clay-600' : 'text-ink-700',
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
                    <span className="text-ink-400 font-mono tabular-nums">{Math.round(dayCompletion)}%</span>
                  </div>
                  <div className="h-1 bg-bone-200 rounded-full overflow-hidden">
                    <div
                      className={cn(
                        'h-full rounded-full transition-[width] duration-mh-slow ease-mh',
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
                        <TinyBadge dotCls={TYPE_CONFIG.checklist.bar} count={d.by_type.checklist} title="Checklists" />
                      )}
                      {d.by_type.housekeeping > 0 && (
                        <TinyBadge dotCls={TYPE_CONFIG.housekeeping.bar} count={d.by_type.housekeeping} title="Governança" />
                      )}
                      {d.by_type.maintenance > 0 && (
                        <TinyBadge dotCls={TYPE_CONFIG.maintenance.bar} count={d.by_type.maintenance} title="Manutenção" />
                      )}
                      {d.by_type.preventive > 0 && (
                        <TinyBadge dotCls={TYPE_CONFIG.preventive.bar} count={d.by_type.preventive} title="Preventiva" />
                      )}
                    </div>
                  )}

                  {d.overdue > 0 && (
                    <div className="mt-2 text-[10px] text-status-alert-text inline-flex items-center gap-1">
                      <AlertCircle size={10} strokeWidth={1.5} />
                      {d.overdue} atrasado{d.overdue === 1 ? '' : 's'}
                    </div>
                  )}
                </>
              ) : (
                <div className="mt-3 mono-label !text-[10px]">
                  Sem agenda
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
      'inline-flex items-center justify-between gap-2 px-3 py-2 rounded-full border',
      count === 0 ? 'opacity-50 bg-bone-100 border-bone-200 text-ink-400' : cls,
    )}>
      <span className="inline-flex items-center gap-1.5">
        {icon}
        <span className="text-[11px] font-medium">{label}</span>
      </span>
      <span className="text-[12px] font-mono tabular-nums font-medium">{count}</span>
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
    <div className="flex h-1.5 gap-px rounded-full overflow-hidden bg-bone-200">
      {Array.from({ length: 24 }, (_, h) => {
        const active = set.has(h)
        const peak = h === peakHour
        return (
          <div
            key={h}
            className={cn(
              'flex-1 transition-colors',
              peak ? 'bg-sage-500 dark:bg-sage-300' : active ? 'bg-sage-300 dark:bg-sage-400' : 'bg-transparent',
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
        'card-luxury group block pl-5 pr-3 py-3 overflow-hidden transition-colors duration-mh-fast',
        overdue && 'border-status-alert-border',
      )}>
      <span className={cn('absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-full', overdue ? 'bg-status-alert' : cfg.bar)} aria-hidden />
      <div className="flex items-start gap-3">
        <span className="mt-1 flex-shrink-0">{statusIcon(entry.status)}</span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className="text-sm font-medium text-ink-700 truncate group-hover:text-sage-600 transition-colors duration-mh-fast">{entry.title}</span>
            <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', cfg.chip)}>
              {cfg.icon}{cfg.label}
            </span>
            {overdue && (
              <span className="text-[10px] px-2 py-0.5 rounded-full border border-status-alert-border bg-status-alert-soft text-status-alert-text inline-flex items-center gap-1">
                <AlertCircle size={9} strokeWidth={1.5} /> atrasado
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-[11px] text-ink-500 flex-wrap">
            <span className="font-mono tabular-nums">{time}</span>
            <span>·</span>
            <span>{entry.assignee}</span>
            {entry.area && <><span>·</span><span>{entry.area}</span></>}
            <span>·</span>
            <span>{statusLabel(entry.status)}</span>
            {entry.completion > 0 && entry.completion < 100 && (
              <>
                <span>·</span>
                <span className="text-clay-600">{entry.completion}%</span>
              </>
            )}
          </div>
        </div>
      </div>
    </Link>
  )
}
