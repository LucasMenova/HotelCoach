'use client'

import { useState, useMemo } from 'react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { useAuth } from '@/contexts/AuthContext'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { useChartColors } from '@/lib/useChartColors'
import {
  ComposedChart, Line, Area, ReferenceLine,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'
import {
  Dumbbell, Flame, Clock, Heart, ChevronRight, Target,
  Pencil, Check, X, Trophy, Star, Award, BarChart3,
  ArrowUp, ArrowDown,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { WellnessSession, WellnessExercise } from '@/lib/types'

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getMonday(d: Date): Date {
  const date = new Date(d)
  const day = date.getDay()
  const diff = date.getDate() - day + (day === 0 ? -6 : 1)
  date.setHours(0, 0, 0, 0)
  date.setDate(diff)
  return date
}

function formatDuration(mins: number): string {
  if (mins >= 60) return `${Math.floor(mins / 60)}h ${mins % 60}min`
  return `${mins}min`
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function OwnerWellnessPage() {
  const { t } = useTheme()
  const chartColors = useChartColors()
  const { wellnessSessions } = useData()
  const { currentUser } = useAuth()
  const { formatRelative } = useLocalizedFormatters()
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [editingGoal, setEditingGoal] = useState(false)
  const [goalDraft, setGoalDraft] = useState(0)

  const userId = currentUser?.id || 'thiago'
  const [weekGoal, setWeekGoal] = useState(userId === 'thiago' ? 6 : 4)

  const userSessions = useMemo(
    () => wellnessSessions.filter(s => s.userId === userId),
    [wellnessSessions, userId],
  )

  const now = new Date()
  const monday = getMonday(now)

  // ── Current week sessions ──────────────────────────────────────────────
  const weekSessions = useMemo(() => {
    const sun = new Date(monday)
    sun.setDate(sun.getDate() + 6)
    sun.setHours(23, 59, 59, 999)
    return userSessions.filter(s => {
      const t = new Date(s.startTime).getTime()
      return t >= monday.getTime() && t <= sun.getTime()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userSessions])

  // ── Previous week sessions (for comparison) ───────────────────────────
  const prevWeekSessions = useMemo(() => {
    const prevMonday = new Date(monday)
    prevMonday.setDate(prevMonday.getDate() - 7)
    const prevSunday = new Date(prevMonday)
    prevSunday.setDate(prevSunday.getDate() + 6)
    prevSunday.setHours(23, 59, 59, 999)
    return userSessions.filter(s => {
      const t = new Date(s.startTime).getTime()
      return t >= prevMonday.getTime() && t <= prevSunday.getTime()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userSessions])

  // ── Week aggregates ────────────────────────────────────────────────────
  const weekCalories = weekSessions.reduce((s, w) => s + w.caloriesBurned, 0)
  const weekDuration = weekSessions.reduce((s, w) => s + w.durationMinutes, 0)
  const weekAvgHR = weekSessions.length > 0
    ? Math.round(weekSessions.reduce((s, w) => s + (w.heartRateAvg || 0), 0) / weekSessions.filter(w => w.heartRateAvg).length) || 0
    : 0
  const activeDaysSet = new Set(weekSessions.map(s => new Date(s.startTime).toDateString()))
  const activeDays = activeDaysSet.size

  // ── Calorie comparison ─────────────────────────────────────────────────
  const prevCalories = prevWeekSessions.reduce((s, w) => s + w.caloriesBurned, 0)
  const calChange = prevCalories > 0
    ? Math.round(((weekCalories - prevCalories) / prevCalories) * 100)
    : 0

  // ── Day dots ───────────────────────────────────────────────────────────
  const weekDays = useMemo(() => {
    const names = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
    return names.map((name, i) => {
      const day = new Date(monday)
      day.setDate(day.getDate() + i)
      const dayEnd = new Date(day)
      dayEnd.setHours(23, 59, 59, 999)
      const session = userSessions.find(s => {
        const t = new Date(s.startTime).getTime()
        return t >= day.getTime() && t <= dayEnd.getTime()
      })
      const isToday = day.toDateString() === now.toDateString()
      const isPast = day.getTime() < now.getTime()
      return { name, session, isToday, isPast, isFuture: !isPast && !isToday }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userSessions])

  // ── Streak ─────────────────────────────────────────────────────────────
  const streakWeeks = useMemo(() => {
    let streak = 0
    for (let w = 0; w < 12; w++) {
      const wStart = new Date(monday)
      wStart.setDate(wStart.getDate() - w * 7)
      const wEnd = new Date(wStart)
      wEnd.setDate(wEnd.getDate() + 6)
      wEnd.setHours(23, 59, 59, 999)
      const count = userSessions.filter(s => {
        const t = new Date(s.startTime).getTime()
        return t >= wStart.getTime() && t <= wEnd.getTime()
      }).length
      if (count > 0) streak++
      else break
    }
    return streak
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userSessions])

  // ── Highlight of the week ──────────────────────────────────────────────
  const highlight = useMemo(() => {
    if (weekSessions.length === 0) return null
    const best = weekSessions.reduce((a, b) => b.caloriesBurned > a.caloriesBurned ? b : a, weekSessions[0])

    // Check personal records: max weight per exercise name across ALL sessions
    const maxWeightMap: Record<string, number> = {}
    for (const session of userSessions) {
      for (const ex of session.exercises) {
        if (ex.weight) {
          maxWeightMap[ex.name] = Math.max(maxWeightMap[ex.name] || 0, ex.weight)
        }
      }
    }

    // Check if this week has any new maxes
    let personalRecord: { name: string; weight: number } | null = null
    for (const session of weekSessions) {
      for (const ex of session.exercises) {
        if (ex.weight && maxWeightMap[ex.name] === ex.weight) {
          // Check if any older session had this same max
          const olderHadSame = userSessions.some(s => {
            if (weekSessions.includes(s)) return false
            return s.exercises.some(e => e.name === ex.name && e.weight === ex.weight)
          })
          if (!olderHadSame) {
            if (!personalRecord || ex.weight > personalRecord.weight) {
              personalRecord = { name: ex.name, weight: ex.weight }
            }
          }
        }
      }
    }

    return { session: best, personalRecord }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekSessions, userSessions])

  // ── Split: cardio vs strength ──────────────────────────────────────────
  const splitData = useMemo(() => {
    let cardioTime = 0
    let strengthTime = 0
    let mixedTime = 0
    const equipCounts: Record<string, number> = {}

    for (const session of weekSessions) {
      for (const ex of session.exercises) {
        const dur = ex.duration || (ex.sets || 1) * 45
        const isCardio = !!ex.distance || (dur > 600 && !ex.sets)
        const isStrength = !!ex.sets && !!ex.reps

        if (isCardio) cardioTime += dur
        else if (isStrength) strengthTime += dur
        else mixedTime += dur

        if (ex.equipment) {
          equipCounts[ex.equipment] = (equipCounts[ex.equipment] || 0) + 1
        }
      }
    }

    const total = cardioTime + strengthTime + mixedTime
    const topEquipment = Object.entries(equipCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name]) => name)

    return {
      cardioTime,
      strengthTime,
      mixedTime,
      total,
      cardioPct: total > 0 ? Math.round((cardioTime / total) * 100) : 0,
      strengthPct: total > 0 ? Math.round((strengthTime / total) * 100) : 0,
      topEquipment,
    }
  }, [weekSessions])

  // ── Trend chart (8 weeks, dual axis) ──────────────────────────────────
  const trendData = useMemo(() => {
    const weeks: { week: string; sessions: number; calories: number }[] = []
    for (let w = 7; w >= 0; w--) {
      const wStart = new Date(monday)
      wStart.setDate(wStart.getDate() - w * 7)
      const wEnd = new Date(wStart)
      wEnd.setDate(wEnd.getDate() + 6)
      wEnd.setHours(23, 59, 59, 999)
      const matched = userSessions.filter(s => {
        const t = new Date(s.startTime).getTime()
        return t >= wStart.getTime() && t <= wEnd.getTime()
      })
      weeks.push({
        week: `${wStart.getDate()}/${wStart.getMonth() + 1}`,
        sessions: matched.length,
        calories: matched.reduce((s, w) => s + w.caloriesBurned, 0),
      })
    }
    return weeks
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userSessions])

  // ── Achievements ───────────────────────────────────────────────────────
  const achievements = useMemo(() => {
    // Heaviest weight
    let heaviest: { name: string; weight: number } | null = null
    // Longest distance
    let longest: { name: string; distance: number } | null = null

    for (const session of userSessions) {
      for (const ex of session.exercises) {
        if (ex.weight && (!heaviest || ex.weight > heaviest.weight)) {
          heaviest = { name: ex.name, weight: ex.weight }
        }
        if (ex.distance && (!longest || ex.distance > longest.distance)) {
          longest = { name: ex.name, distance: ex.distance }
        }
      }
    }

    return { heaviest, longest, totalSessions: userSessions.length }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userSessions])

  const goalPct = Math.min((activeDays / weekGoal) * 100, 100)

  // ─── Render ────────────────────────────────────────────────────────────

  return (
    <>
      <Header title={t('wellness.myWellness')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">

        {/* ═══ 1. HERO — "Esta semana" ═══ */}
        <div className="card-luxury p-5 relative">
          {/* Header row */}
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Target size={16} strokeWidth={1.5} className="text-sage-500" />
              <h3 className="text-sm font-semibold text-ink-600 dark:text-white">
                Esta semana
              </h3>
            </div>
            <div className="flex items-center gap-2">
              {streakWeeks > 1 && (
                <span className="text-[11px] font-medium text-sage-600 bg-sage-50 dark:bg-sage-900 dark:text-sage-300 px-2 py-0.5 rounded-full flex items-center gap-1">
                  <Trophy size={10} strokeWidth={1.5} /> {streakWeeks} semanas
                </span>
              )}
            </div>
          </div>

          {/* Progress bar */}
          <div className="mb-4">
            <div className="flex items-center justify-between mb-1.5">
              {!editingGoal ? (
                <button
                  onClick={() => { setGoalDraft(weekGoal); setEditingGoal(true) }}
                  className="text-xs text-ink-500 dark:text-ink-400 hover:text-sage-600 flex items-center gap-1 transition-colors"
                >
                  <span className="font-display text-lg text-ink-700 dark:text-white leading-none">{activeDays}</span>
                  <span className="text-ink-400">de {weekGoal} meta</span>
                  <Pencil size={11} strokeWidth={1.5} className="ml-1 opacity-50" />
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  {[3, 4, 5, 6, 7].map(n => (
                    <button
                      key={n}
                      onClick={() => setGoalDraft(n)}
                      className={cn(
                        'w-7 h-7 rounded-full text-xs font-medium transition-all',
                        goalDraft === n
                          ? 'bg-sage-500 text-white'
                          : 'bg-bone-100 dark:bg-ink-500 text-ink-500 hover:bg-sage-100',
                      )}
                    >
                      {n}
                    </button>
                  ))}
                  <button onClick={() => { setWeekGoal(goalDraft); setEditingGoal(false) }} className="p-1 text-sage-500"><Check size={14} strokeWidth={1.5} /></button>
                  <button onClick={() => setEditingGoal(false)} className="p-1 text-ink-400"><X size={14} strokeWidth={1.5} /></button>
                </div>
              )}
              {activeDays >= weekGoal && (
                <span className="text-[11px] font-medium text-sage-600 dark:text-sage-400">Meta atingida!</span>
              )}
            </div>
            <div className="w-full h-3 bg-bone-100 dark:bg-ink-500 rounded-full overflow-hidden">
              <div
                className="h-full bg-sage-500 rounded-full transition-all duration-500"
                style={{ width: `${goalPct}%` }}
              />
            </div>
          </div>

          {/* 4 metric mini-cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            <div className="bg-bone-50 dark:bg-ink-600 rounded-xl p-3">
              <div className="flex items-center gap-1.5 mb-1">
                <Dumbbell size={12} strokeWidth={1.5} className="text-sage-500" />
                <span className="text-[10px] text-ink-400 uppercase tracking-wide">Treinos</span>
              </div>
              <p className="font-display text-xl text-ink-700 dark:text-white leading-none">
                {weekSessions.length}<span className="text-sm text-ink-400 font-sans">/{weekGoal} meta</span>
              </p>
            </div>
            <div className="bg-bone-50 dark:bg-ink-600 rounded-xl p-3">
              <div className="flex items-center gap-1.5 mb-1">
                <Flame size={12} strokeWidth={1.5} className="text-orange-500" />
                <span className="text-[10px] text-ink-400 uppercase tracking-wide">Calorias</span>
              </div>
              <div className="flex items-center gap-1.5">
                <p className="font-display text-xl text-ink-700 dark:text-white leading-none">
                  {weekCalories.toLocaleString()}
                </p>
                {calChange !== 0 && (
                  <span className={cn(
                    'text-[10px] font-medium flex items-center gap-0.5',
                    calChange > 0 ? 'text-green-500' : 'text-status-alert-dot',
                  )}>
                    {calChange > 0 ? <ArrowUp size={10} strokeWidth={1.5} /> : <ArrowDown size={10} strokeWidth={1.5} />}
                    {Math.abs(calChange)}%
                  </span>
                )}
              </div>
            </div>
            <div className="bg-bone-50 dark:bg-ink-600 rounded-xl p-3">
              <div className="flex items-center gap-1.5 mb-1">
                <Clock size={12} strokeWidth={1.5} className="text-status-progress-dot" />
                <span className="text-[10px] text-ink-400 uppercase tracking-wide">Duração</span>
              </div>
              <p className="font-display text-xl text-ink-700 dark:text-white leading-none">
                {formatDuration(weekDuration)}
              </p>
            </div>
            <div className="bg-bone-50 dark:bg-ink-600 rounded-xl p-3">
              <div className="flex items-center gap-1.5 mb-1">
                <Heart size={12} strokeWidth={1.5} className="text-red-400" />
                <span className="text-[10px] text-ink-400 uppercase tracking-wide">FC Média</span>
              </div>
              <p className="font-display text-xl text-ink-700 dark:text-white leading-none">
                {weekAvgHR > 0 ? `${weekAvgHR}` : '—'}<span className="text-sm text-ink-400 font-sans"> bpm</span>
              </p>
            </div>
          </div>

          {/* Day dots */}
          <div className="flex justify-between gap-1">
            {weekDays.map((d, i) => (
              <div key={i} className="flex flex-col items-center gap-1.5 flex-1">
                <span className={cn(
                  'text-[10px] font-medium',
                  d.isToday ? 'text-sage-600 dark:text-sage-400' : 'text-ink-400',
                )}>
                  {d.name}
                </span>
                <div className={cn(
                  'w-8 h-8 rounded-full flex items-center justify-center text-xs font-medium transition-all',
                  d.session
                    ? 'bg-sage-500 text-white shadow-sm'
                    : d.isToday
                      ? 'border-2 border-sage-300 text-sage-500'
                      : d.isFuture
                        ? 'bg-bone-50 dark:bg-ink-600 text-ink-300'
                        : 'bg-bone-100 dark:bg-ink-500 text-ink-300',
                )}>
                  {d.session ? <Check size={14} strokeWidth={1.5} /> : ''}
                </div>
                {d.session ? (
                  <span className="text-[10px] text-ink-400">{d.session.durationMinutes}min</span>
                ) : (
                  <span className="text-[10px] text-transparent select-none">—</span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* ═══ 2. HIGHLIGHT — "Destaque da semana" ═══ */}
        {highlight && (
          <div className="card-luxury p-5">
            <div className="flex items-center gap-2 mb-3">
              <Star size={16} strokeWidth={1.5} className="text-clay-300" />
              <h3 className="text-sm font-semibold text-ink-600 dark:text-white">
                Destaque da semana
              </h3>
            </div>
            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 w-11 h-11 rounded-xl bg-status-attention-soft dark:bg-amber-900/30 flex items-center justify-center">
                <Flame size={18} strokeWidth={1.5} className="text-clay-300" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-ink-600 dark:text-white">
                  {new Date(highlight.session.startTime).toLocaleDateString('pt-BR', { weekday: 'long' })}
                  {' — '}
                  {formatDuration(highlight.session.durationMinutes)}
                </p>
                <p className="text-xs text-ink-500 dark:text-ink-400 mt-0.5">
                  {highlight.session.caloriesBurned} cal
                  {highlight.session.heartRateMax && ` · FC max ${highlight.session.heartRateMax} bpm`}
                  {` · ${highlight.session.exercises.length} exercícios`}
                </p>
                {highlight.personalRecord && (
                  <div className="mt-2 inline-flex items-center gap-1.5 bg-status-attention-soft dark:bg-amber-900/30 text-status-attention-text dark:text-amber-300 px-2.5 py-1 rounded-lg text-xs font-medium">
                    <Award size={12} strokeWidth={1.5} />
                    Recorde pessoal! {highlight.personalRecord.name} — {highlight.personalRecord.weight}kg
                  </div>
                )}
              </div>
              <button
                onClick={() => setExpandedId(expandedId === highlight.session.id ? null : highlight.session.id)}
                className="text-xs text-sage-600 dark:text-sage-400 hover:text-sage-700 font-medium flex items-center gap-0.5 flex-shrink-0"
              >
                Ver <ChevronRight size={12} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {/* ═══ 3. SPLIT — "Distribuição" ═══ */}
        {weekSessions.length > 0 && splitData.total > 0 && (
          <div className="card-luxury p-5">
            <div className="flex items-center gap-2 mb-4">
              <BarChart3 size={16} strokeWidth={1.5} className="text-sage-500" />
              <h3 className="text-sm font-semibold text-ink-600 dark:text-white">
                Distribuição
              </h3>
            </div>

            <div className="space-y-3">
              {/* Cardio bar */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-medium text-ink-500 dark:text-ink-300">Cardio</span>
                  <span className="text-xs text-ink-400">
                    {splitData.cardioPct}% · {Math.round(splitData.cardioTime / 60)}min
                  </span>
                </div>
                <div className="w-full h-2.5 bg-bone-100 dark:bg-ink-500 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-400 rounded-full transition-all duration-500"
                    style={{ width: `${splitData.cardioPct}%` }}
                  />
                </div>
              </div>
              {/* Strength bar */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-medium text-ink-500 dark:text-ink-300">Força</span>
                  <span className="text-xs text-ink-400">
                    {splitData.strengthPct}% · {Math.round(splitData.strengthTime / 60)}min
                  </span>
                </div>
                <div className="w-full h-2.5 bg-bone-100 dark:bg-ink-500 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-sage-400 rounded-full transition-all duration-500"
                    style={{ width: `${splitData.strengthPct}%` }}
                  />
                </div>
              </div>
            </div>

            {splitData.topEquipment.length > 0 && (
              <div className="mt-4 pt-3 border-t border-bone-100 dark:border-ink-500">
                <p className="text-[11px] text-ink-400 mb-1">Máquinas mais usadas:</p>
                <div className="flex flex-wrap gap-1.5">
                  {splitData.topEquipment.map(eq => (
                    <span
                      key={eq}
                      className="text-[11px] bg-bone-100 dark:bg-ink-500 text-ink-500 dark:text-ink-300 px-2 py-0.5 rounded-full"
                    >
                      {eq}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ═══ 4. TREND CHART — Improved ═══ */}
        <div className="card-luxury p-5">
          <h3 className="text-sm font-semibold text-ink-600 dark:text-white mb-4">
            {t('wellness.trend')}
          </h3>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                <XAxis
                  dataKey="week"
                  tick={{ fontSize: 11, fill: chartColors.axisTick }}
                />
                <YAxis
                  yAxisId="left"
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: chartColors.axisTick }}
                  domain={[0, 'auto']}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fontSize: 11, fill: chartColors.axisTick }}
                  domain={[0, 'auto']}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: chartColors.tooltipBg,
                    border: `1px solid ${chartColors.tooltipBorder}`,
                    borderRadius: 8,
                    fontSize: 12,
                    color: chartColors.tooltipText,
                  }}
                />
                <ReferenceLine
                  yAxisId="left"
                  y={weekGoal}
                  stroke={chartColors.sage}
                  strokeDasharray="6 4"
                  label={{ value: 'meta', position: 'insideTopLeft', fontSize: 10, fill: chartColors.axisTick }}
                />
                <Area
                  yAxisId="right"
                  type="monotone"
                  dataKey="calories"
                  fill={chartColors.sage}
                  fillOpacity={0.15}
                  stroke="none"
                  name="Calorias"
                />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="sessions"
                  stroke={chartColors.sage}
                  strokeWidth={1.5}
                  dot={{ r: 4, fill: chartColors.sage }}
                  name="Treinos"
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* ═══ 5. RECENT SESSIONS — Redesigned ═══ */}
        <div>
          <h3 className="text-sm font-semibold text-ink-600 dark:text-white mb-3">
            {t('wellness.lastSessions')}
          </h3>
          {userSessions.length === 0 ? (
            <div className="card-luxury p-8 text-center">
              <Dumbbell size={28} strokeWidth={1.5} className="mx-auto text-ink-200 mb-2" />
              <p className="text-sm text-ink-400">{t('wellness.noSessions')}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {userSessions.slice(0, 8).map(session => {
                const isOpen = expandedId === session.id
                const maxDur = Math.max(...session.exercises.map(e => e.duration || (e.sets || 1) * 45), 1)
                const hourLabel = new Date(session.startTime).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
                const isToday = new Date(session.startTime).toDateString() === now.toDateString()
                const highCal = session.caloriesBurned > 500
                const equipNames = session.exercises
                  .map(e => e.equipment)
                  .filter((e): e is string => !!e)
                  .filter((v, i, a) => a.indexOf(v) === i)

                return (
                  <div key={session.id} className="card-luxury overflow-hidden">
                    <div className="p-4 flex items-center gap-3">
                      {/* Colored dot */}
                      <div className={cn(
                        'w-2.5 h-2.5 rounded-full flex-shrink-0',
                        isToday ? 'bg-sage-400' : highCal ? 'bg-status-attention-soft0' : 'bg-ink-300 dark:bg-ink-500',
                      )} />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-ink-600 dark:text-white">
                          {hourLabel} · {formatDuration(session.durationMinutes)} · {session.caloriesBurned} cal
                          {session.heartRateAvg && (
                            <span className="ml-2 inline-flex items-center gap-0.5 text-ink-400">
                              <Heart size={10} strokeWidth={1.5} className="text-red-400" /> {session.heartRateAvg}
                            </span>
                          )}
                        </p>
                        {equipNames.length > 0 && (
                          <p className="text-[11px] text-ink-400 mt-0.5 truncate">
                            {equipNames.join(' · ')}
                          </p>
                        )}
                      </div>
                      <button
                        onClick={() => setExpandedId(isOpen ? null : session.id)}
                        className={cn(
                          'flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                          isOpen
                            ? 'bg-sage-500 text-white'
                            : 'bg-bone-50 dark:bg-ink-500 text-ink-500 dark:text-ink-300 hover:bg-sage-50',
                        )}
                      >
                        {isOpen ? 'Fechar' : 'Ver treino'}
                        <ChevronRight size={12} strokeWidth={1.5} className={cn('transition-transform', isOpen && 'rotate-90')} />
                      </button>
                    </div>

                    {/* Expanded: full workout breakdown */}
                    {isOpen && (
                      <div className="border-t border-bone-100 dark:border-ink-500">
                        <div className="flex flex-wrap gap-x-5 gap-y-1 px-4 py-3 bg-bone-50/50 dark:bg-ink-600/50 text-[11px] text-ink-500 dark:text-ink-400">
                          <span>{t('wellness.duration')}: <b className="text-ink-600 dark:text-white">{formatDuration(session.durationMinutes)}</b></span>
                          <span>{t('wellness.calories')}: <b className="text-ink-600 dark:text-white">{session.caloriesBurned}</b></span>
                          <span>MOVEs: <b className="text-ink-600 dark:text-white">{session.moves}</b></span>
                          {session.heartRateAvg && <span>FC: <b className="text-ink-600 dark:text-white">{session.heartRateAvg}</b> / {session.heartRateMax} bpm</span>}
                          <span>{session.exercises.length} {t('wellness.exercises')}</span>
                        </div>
                        <div className="px-4 pb-4 pt-2 space-y-2.5">
                          {session.exercises.map((ex, idx) => {
                            const durSec = ex.duration || (ex.sets || 1) * 45
                            const barPct = Math.min((durSec / maxDur) * 100, 100)
                            const isCardio = !!ex.distance || (ex.duration && ex.duration > 600)

                            return (
                              <div key={idx} className="group">
                                <div className="flex items-center justify-between mb-1">
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <span className="text-sm font-medium text-ink-600 dark:text-white truncate">{ex.name}</span>
                                    {ex.equipment && (
                                      <span className="text-[10px] text-ink-400 bg-bone-100 dark:bg-ink-500 px-1.5 py-0.5 rounded flex-shrink-0">{ex.equipment}</span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-3 text-xs text-ink-500 dark:text-ink-400 flex-shrink-0 ml-3">
                                    {ex.weight && (
                                      <span className="font-semibold text-ink-600 dark:text-white">{ex.weight}kg</span>
                                    )}
                                    {ex.sets && (
                                      <span>{ex.sets}x{ex.reps}</span>
                                    )}
                                    {ex.calories && (
                                      <span className="text-orange-500">{ex.calories} cal</span>
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <div className="flex-1 h-2 bg-bone-100 dark:bg-ink-500 rounded-full overflow-hidden">
                                    <div
                                      className={cn(
                                        'h-full rounded-full transition-all',
                                        isCardio ? 'bg-blue-400' : 'bg-sage-400',
                                      )}
                                      style={{ width: `${barPct}%` }}
                                    />
                                  </div>
                                  <span className="text-[10px] text-ink-400 w-10 text-right flex-shrink-0">
                                    {durSec >= 60 ? `${Math.floor(durSec / 60)}min` : `${durSec}s`}
                                  </span>
                                </div>
                                {ex.distance && (
                                  <p className="text-[10px] text-ink-400 mt-0.5">{(ex.distance / 1000).toFixed(1)}km</p>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* ═══ 6. ACHIEVEMENTS — "Conquistas" ═══ */}
        {userSessions.length > 0 && (
          <div className="card-luxury p-5">
            <div className="flex items-center gap-2 mb-4">
              <Award size={16} strokeWidth={1.5} className="text-sage-500" />
              <h3 className="text-sm font-semibold text-ink-600 dark:text-white">
                Conquistas
              </h3>
            </div>
            <div className="space-y-2.5 text-sm text-ink-500 dark:text-ink-300">
              {streakWeeks > 0 && (
                <div className="flex items-center gap-3">
                  <span className="flex-shrink-0 w-8 h-8 rounded-lg bg-status-alert-soft dark:bg-orange-900/30 flex items-center justify-center">
                    <Flame size={16} strokeWidth={1.5} className="text-orange-500" />
                  </span>
                  <span>{streakWeeks} semana{streakWeeks > 1 ? 's' : ''} consecutiva{streakWeeks > 1 ? 's' : ''}</span>
                </div>
              )}
              {achievements.heaviest && (
                <div className="flex items-center gap-3">
                  <span className="flex-shrink-0 w-8 h-8 rounded-lg bg-sage-50 dark:bg-sage-900/30 flex items-center justify-center">
                    <Dumbbell size={16} strokeWidth={1.5} className="text-sage-500" />
                  </span>
                  <span>Recorde: {achievements.heaviest.name} {achievements.heaviest.weight}kg</span>
                </div>
              )}
              {achievements.longest && (
                <div className="flex items-center gap-3">
                  <span className="flex-shrink-0 w-8 h-8 rounded-lg bg-status-progress-soft dark:bg-blue-900/30 flex items-center justify-center">
                    <Target size={16} strokeWidth={1.5} className="text-status-progress-dot" />
                  </span>
                  <span>Maior distância: {(achievements.longest.distance / 1000).toFixed(1)}km</span>
                </div>
              )}
              <div className="flex items-center gap-3">
                <span className="flex-shrink-0 w-8 h-8 rounded-lg bg-bone-100 dark:bg-ink-500 flex items-center justify-center">
                  <BarChart3 size={16} strokeWidth={1.5} className="text-ink-500 dark:text-ink-400" />
                </span>
                <span>{achievements.totalSessions} treinos registrados</span>
              </div>
            </div>
          </div>
        )}

      </div>
    </>
  )
}
