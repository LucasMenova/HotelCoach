'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, TrendingUp, TrendingDown, CalendarCheck, Zap, Home, Sparkles } from 'lucide-react'
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip as ReTooltip } from 'recharts'
import Link from 'next/link'
import toast from 'react-hot-toast'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { useChartColors } from '@/lib/useChartColors'
import { cn, formatCurrency, expenseCategoryKey } from '@/lib/utils'
import { allDeviationAlerts } from '@/lib/intelligence/deviationRules'
import { costPerDay, expensesInMonth, projectMonthClose, sumExpenses } from '@/lib/intelligence/projections'
import { generateMonthlyDigest } from '@/lib/intelligence/monthlyDigest'
import type { Expense, MonthlyBudget, OccupancyLog, DeviationAlert } from '@/lib/types'

interface Props {
  expenses: Expense[]
  occupancy: OccupancyLog[]
  budget: MonthlyBudget
  ownerView?: boolean
}

export function IntelligenceTab({ expenses, occupancy, budget, ownerView }: Props) {
  const { t } = useTheme()
  const { addDigest, capexProjects } = useData()
  const today = useMemo(() => new Date(), [])
  const prevMonth = useMemo(() => {
    const d = new Date(today)
    d.setMonth(d.getMonth() - 1)
    return d
  }, [today])

  const alerts = useMemo(
    () => allDeviationAlerts(expenses, budget, today),
    [expenses, budget, today],
  )

  const cpd = useMemo(() => costPerDay(expenses, occupancy, today), [expenses, occupancy, today])

  const monthExpenses = useMemo(
    () => expensesInMonth(expenses, today.getFullYear(), today.getMonth()),
    [expenses, today],
  )
  const monthSpent = sumExpenses(monthExpenses)
  const projection = projectMonthClose(monthSpent, today)

  return (
    <div className="space-y-5">
      {!ownerView && <CostPerDaySection cpd={cpd} t={t} />}
      <DeviationAlertsSection alerts={alerts} t={t} />
      <MonthProjectionSection
        t={t}
        today={today}
        monthSpent={monthSpent}
        projection={projection}
        budget={budget}
      />
      {!ownerView && <MonthAnatomySection monthExpenses={monthExpenses} t={t} />}
      {!ownerView && (
        <div className="card-luxury p-5 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Sparkles size={14} strokeWidth={1.5} className="text-sage-500" />
              <p className="text-sm font-medium text-ink-600">{t('digest.title')}</p>
            </div>
            <p className="text-xs text-ink-400">{t('digest.prototype')}</p>
          </div>
          <button
            onClick={() => {
              const digest = generateMonthlyDigest(
                'alphaville',
                prevMonth.getFullYear(),
                prevMonth.getMonth(),
                expenses,
                budget,
                capexProjects,
              )
              addDigest(digest)
              toast.success(t('digest.generated'))
            }}
            className="flex items-center gap-1.5 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2 rounded-xl text-xs font-medium transition-colors"
          >
            <Sparkles size={14} strokeWidth={1.5} />
            {t('digest.generate')} {prevMonth.toLocaleDateString('pt-BR', { month: 'long' })}
          </button>
        </div>
      )}
    </div>
  )
}

/* ─── Cost per day ─────────────────────────────────────────────────── */

function CostPerDaySection({ cpd, t }: { cpd: ReturnType<typeof costPerDay>; t: (k: string) => string }) {
  return (
    <div className="card-luxury p-5">
      <div className="flex items-center gap-2 mb-3">
        <Home size={14} strokeWidth={1.5} className="text-ink-400" />
        <h3 className="font-medium text-sm text-ink-600">{t('intel.costPerDay')}</h3>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-bone-50 rounded-xl p-3">
          <p className="text-[10px] uppercase tracking-wide text-ink-400">{t('intel.costOccupied')}</p>
          <p className="font-display text-xl text-ink-700 mt-1">{formatCurrency(cpd.costPerOccupiedDay)}</p>
          <p className="text-[10px] text-ink-400 mt-0.5">{cpd.occupiedDays} {t('intel.occupiedDays')}</p>
        </div>
        <div className="bg-bone-50 rounded-xl p-3">
          <p className="text-[10px] uppercase tracking-wide text-ink-400">{t('intel.costEmpty')}</p>
          <p className="font-display text-xl text-ink-700 mt-1">{formatCurrency(cpd.costPerEmptyDay)}</p>
          <p className="text-[10px] text-ink-400 mt-0.5">{cpd.emptyDays} {t('intel.emptyDays')}</p>
        </div>
        <div className={cn('rounded-xl p-3', cpd.costPerGuestDay !== null ? 'bg-bone-50' : 'bg-bone-50/40')}>
          <p className="text-[10px] uppercase tracking-wide text-ink-400">{t('intel.costPerGuestDay')}</p>
          <p className="font-display text-xl text-ink-700 mt-1">
            {cpd.costPerGuestDay !== null ? formatCurrency(cpd.costPerGuestDay) : '—'}
          </p>
          <p className="text-[10px] text-ink-400 mt-0.5">{t('intel.costPerGuestDayNote')}</p>
        </div>
      </div>
    </div>
  )
}

/* ─── Deviation alerts ─────────────────────────────────────────────── */

function DeviationAlertsSection({ alerts, t }: { alerts: DeviationAlert[]; t: (k: string) => string }) {
  const severityStyle: Record<DeviationAlert['severity'], string> = {
    info: 'bg-status-progress-soft border-status-progress-border text-status-progress-text',
    warning: 'bg-status-attention-soft border-status-attention-border text-status-attention-text',
    critical: 'bg-status-alert-soft border-status-alert-border text-status-alert-text',
  }
  const iconBySeverity: Record<DeviationAlert['severity'], React.ReactNode> = {
    info: <AlertTriangle size={16} strokeWidth={1.5} />,
    warning: <AlertTriangle size={16} strokeWidth={1.5} />,
    critical: <Zap size={16} strokeWidth={1.5} />,
  }
  return (
    <div className="card-luxury p-5">
      <div className="flex items-center gap-2 mb-3">
        <AlertTriangle size={14} strokeWidth={1.5} className="text-clay-300" />
        <h3 className="font-medium text-sm text-ink-600">{t('intel.deviationAlerts')}</h3>
      </div>
      {alerts.length === 0 ? (
        <p className="text-xs text-ink-400 italic">{t('intel.noAlerts')}</p>
      ) : (
        <div className="space-y-2">
          {alerts.map(alert => {
            const body = (
              <div className={cn('rounded-xl border p-3 flex items-start gap-3', severityStyle[alert.severity])}>
                <span className="flex-shrink-0 mt-0.5">{iconBySeverity[alert.severity]}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">{alert.title}</p>
                  <p className="text-xs opacity-80 mt-0.5">{alert.detail}</p>
                </div>
                {alert.amount !== undefined && (
                  <p className="text-xs font-medium flex-shrink-0">+{formatCurrency(alert.amount)}</p>
                )}
              </div>
            )
            return alert.actionHref ? (
              <Link key={alert.id} href={alert.actionHref} className="block">
                {body}
              </Link>
            ) : (
              <div key={alert.id}>{body}</div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ─── Month projection ─────────────────────────────────────────────── */

function MonthProjectionSection({
  t, today, monthSpent, projection, budget,
}: {
  t: (k: string) => string
  today: Date
  monthSpent: number
  projection: number | null
  budget: MonthlyBudget
}) {
  const budgetPct = budget.total > 0 && projection !== null
    ? (projection / budget.total) * 100
    : null
  const over = budgetPct !== null && budgetPct > 100
  return (
    <div className="card-luxury p-5">
      <div className="flex items-center gap-2 mb-3">
        <CalendarCheck size={14} strokeWidth={1.5} className="text-ink-400" />
        <h3 className="font-medium text-sm text-ink-600">{t('intel.projectedClose')}</h3>
      </div>
      {projection === null ? (
        <p className="text-xs text-ink-400 italic">{t('intel.projectedNotYet')}</p>
      ) : (
        <div>
          <div className="flex items-baseline gap-3 mb-1">
            <p className="font-display text-3xl text-ink-700">{formatCurrency(projection)}</p>
            {budgetPct !== null && (
              <span className={cn('text-sm font-medium flex items-center gap-1', over ? 'text-status-alert' : 'text-sage-600')}>
                {over ? <TrendingUp size={14} strokeWidth={1.5} /> : <TrendingDown size={14} strokeWidth={1.5} />}
                {Math.round(budgetPct)}% {t('intel.vsBudget')}
              </span>
            )}
          </div>
          <p className="text-xs text-ink-400">{t('intel.projectedCloseDetail')}</p>
          <div className="mt-3 h-1.5 bg-bone-100 rounded-full overflow-hidden">
            <div
              className={cn('h-full rounded-full', over ? 'bg-status-red' : budgetPct && budgetPct > 80 ? 'bg-status-yellow' : 'bg-sage-400')}
              style={{ width: `${Math.min(budgetPct ?? 0, 100)}%` }}
            />
          </div>
          <p className="text-[10px] text-ink-400 mt-2">
            {formatCurrency(monthSpent)} registrados · dia {today.getDate()}
          </p>
        </div>
      )}
    </div>
  )
}

/* ─── Month anatomy ────────────────────────────────────────────────── */

function MonthAnatomySection({ monthExpenses, t }: { monthExpenses: Expense[]; t: (k: string) => string }) {
  const chartColors = useChartColors()
  const [drill, setDrill] = useState<string | null>(null)
  const byCategory = useMemo(() => {
    const map = new Map<string, number>()
    for (const e of monthExpenses) map.set(e.category, (map.get(e.category) || 0) + e.amount)
    return Array.from(map, ([category, value]) => ({ category, value }))
      .sort((a, b) => b.value - a.value)
  }, [monthExpenses])

  const PALETTE = ['#3D7C6F', '#6B8F73', '#93B09A', '#C9956B', '#B07D55', '#9C8A72', '#6B7280', '#4A4A54', '#2D5C52']

  const drillExpenses = drill ? monthExpenses.filter(e => e.category === drill) : []

  return (
    <div className="card-luxury p-5">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-medium text-sm text-ink-600">{t('intel.monthAnatomy')}</h3>
        {drill && (
          <button onClick={() => setDrill(null)} className="text-xs text-sage-600 hover:text-sage-700">
            ← {t('intel.categorySpend')}
          </button>
        )}
      </div>

      {!drill ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={byCategory}
                  dataKey="value"
                  nameKey="category"
                  cx="50%"
                  cy="50%"
                  innerRadius={40}
                  outerRadius={80}
                  paddingAngle={1}
                  onClick={(entry: { category?: string }) => entry.category && setDrill(entry.category)}
                >
                  {byCategory.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} cursor="pointer" />)}
                </Pie>
                <ReTooltip
                  formatter={(v: number) => formatCurrency(v)}
                  labelFormatter={(l) => t(expenseCategoryKey(String(l)))}
                  contentStyle={{ borderRadius: 8, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, fontSize: 12 }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="space-y-1.5">
            {byCategory.map((c, i) => (
              <button
                key={c.category}
                onClick={() => setDrill(c.category)}
                className="w-full flex items-center gap-2 p-2 rounded-lg hover:bg-bone-50 transition-colors text-left"
              >
                <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: PALETTE[i % PALETTE.length] }} />
                <span className="flex-1 text-xs text-ink-500 truncate">{t(expenseCategoryKey(c.category))}</span>
                <span className="text-xs font-medium text-ink-600">{formatCurrency(c.value)}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="divide-y divide-bone-100">
          <p className="text-xs text-ink-500 pb-2">{t(expenseCategoryKey(drill))}</p>
          {drillExpenses.map(e => (
            <div key={e.id} className="py-2 flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-ink-600 truncate">{e.description}</p>
                {e.supplierName && <p className="text-[10px] text-ink-400">{e.supplierName}</p>}
              </div>
              <p className="text-sm text-ink-700 font-medium flex-shrink-0">{formatCurrency(e.amount)}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
