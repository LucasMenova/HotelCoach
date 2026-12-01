'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, TrendingUp, TrendingDown, CalendarCheck, Zap, Home, Sparkles, ArrowLeft, ChevronRight } from 'lucide-react'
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
import { CountUp } from '@/components/fx/Motion'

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
        <div className="cc-card-agora p-5 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sage-500 text-bone-50">
              <Sparkles size={15} strokeWidth={1.5} />
            </span>
            <div>
              <p className="font-display text-[18px] leading-tight text-ink-700">{t('digest.title')}</p>
              <p className="text-xs text-ink-400 mt-0.5">{t('digest.prototype')}</p>
            </div>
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
            type="button"
            className="cc-btn-primary !px-4 !py-2 !text-xs"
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
    <div className="card-luxury p-6">
      <SectionHead icon={<Home size={14} strokeWidth={1.5} />} title={t('intel.costPerDay')} />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-bone-100 rounded-[16px] p-4">
          <p className="mono-label">{t('intel.costOccupied')}</p>
          <p className="font-display text-[24px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
            <CountUp value={cpd.costPerOccupiedDay} format={formatCurrency} />
          </p>
          <p className="text-[11px] text-ink-400 mt-2">{cpd.occupiedDays} {t('intel.occupiedDays')}</p>
        </div>
        <div className="bg-bone-100 rounded-[16px] p-4">
          <p className="mono-label">{t('intel.costEmpty')}</p>
          <p className="font-display text-[24px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
            <CountUp value={cpd.costPerEmptyDay} format={formatCurrency} />
          </p>
          <p className="text-[11px] text-ink-400 mt-2">{cpd.emptyDays} {t('intel.emptyDays')}</p>
        </div>
        <div className={cn('rounded-[16px] p-4', cpd.costPerGuestDay !== null ? 'bg-bone-100' : 'border border-dashed border-bone-300')}>
          <p className="mono-label">{t('intel.costPerGuestDay')}</p>
          <p className="font-display text-[24px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
            {cpd.costPerGuestDay !== null ? <CountUp value={cpd.costPerGuestDay} format={formatCurrency} /> : '—'}
          </p>
          <p className="text-[11px] text-ink-400 mt-2">{t('intel.costPerGuestDayNote')}</p>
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
    <div className="card-luxury p-6">
      <SectionHead
        icon={<AlertTriangle size={14} strokeWidth={1.5} />}
        title={t('intel.deviationAlerts')}
        meta={alerts.length > 0 ? String(alerts.length) : undefined}
      />
      {alerts.length === 0 ? (
        <div className="flex items-center gap-2.5 rounded-[16px] bg-bone-100 px-4 py-3">
          <span aria-hidden className="status-dot-green h-2 w-2 rounded-full" />
          <p className="text-sm text-ink-500">{t('intel.noAlerts')}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {alerts.map(alert => {
            const body = (
              <div className={cn('rounded-[16px] border p-4 flex items-start gap-3 transition-colors duration-mh-fast ease-mh', severityStyle[alert.severity])}>
                <span className="flex-shrink-0 mt-0.5">{iconBySeverity[alert.severity]}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">{alert.title}</p>
                  <p className="text-xs opacity-80 mt-0.5 leading-relaxed">{alert.detail}</p>
                </div>
                {alert.amount !== undefined && (
                  <p className="font-mono text-[11.5px] font-medium flex-shrink-0 tabular-nums">+{formatCurrency(alert.amount)}</p>
                )}
                {alert.actionHref ? (
                  <ChevronRight size={14} strokeWidth={1.5} className="mt-0.5 flex-shrink-0 opacity-60 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
                ) : null}
              </div>
            )
            return alert.actionHref ? (
              <Link key={alert.id} href={alert.actionHref} className="group block">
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
    <div className="card-luxury p-6">
      <SectionHead icon={<CalendarCheck size={14} strokeWidth={1.5} />} title={t('intel.projectedClose')} />
      {projection === null ? (
        <p className="mono-label !normal-case !tracking-[0.02em]">{t('intel.projectedNotYet')}</p>
      ) : (
        <div>
          <div className="flex items-baseline gap-3 mb-2 flex-wrap">
            <p className="font-display text-[36px] leading-none tracking-[-0.025em] text-ink-700 tabular-nums">
              <CountUp value={projection} format={formatCurrency} />
            </p>
            {budgetPct !== null && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] font-medium',
                  over
                    ? 'bg-status-alert-soft text-status-alert-text border-status-alert-border'
                    : 'bg-status-ready-soft text-status-ready-text border-status-ready-border',
                )}
              >
                {over ? <TrendingUp size={13} strokeWidth={1.5} /> : <TrendingDown size={13} strokeWidth={1.5} />}
                {Math.round(budgetPct)}% {t('intel.vsBudget')}
              </span>
            )}
          </div>
          <p className="text-xs text-ink-400">{t('intel.projectedCloseDetail')}</p>
          <div className="mt-4 h-1.5 bg-bone-100 rounded-full overflow-hidden">
            <div
              className={cn('h-full rounded-full transition-[width] duration-mh-slow ease-mh', over ? 'bg-mh-alert-critical' : budgetPct && budgetPct > 80 ? 'bg-clay-400' : 'bg-sage-500')}
              style={{ width: `${Math.min(budgetPct ?? 0, 100)}%` }}
            />
          </div>
          <p className="mono-label mt-2.5">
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

  const PALETTE = chartColors.series

  const drillExpenses = drill ? monthExpenses.filter(e => e.category === drill) : []

  return (
    <div className="card-luxury p-6">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h3 className="font-display text-[20px] leading-tight tracking-[-0.015em] text-ink-700">{t('intel.monthAnatomy')}</h3>
        {drill && (
          <button
            type="button"
            onClick={() => setDrill(null)}
            className="group cc-btn-ghost !px-3 !py-1.5 !text-xs"
          >
            <ArrowLeft size={13} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
            {t('intel.categorySpend')}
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
                  stroke={chartColors.surface}
                  strokeWidth={2}
                  onClick={(entry: { category?: string }) => entry.category && setDrill(entry.category)}
                >
                  {byCategory.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} cursor="pointer" />)}
                </Pie>
                <ReTooltip
                  formatter={(v: number) => formatCurrency(v)}
                  labelFormatter={(l) => t(expenseCategoryKey(String(l)))}
                  itemStyle={{ color: chartColors.tooltipText }}
                  contentStyle={{ borderRadius: 14, border: '1px solid ' + chartColors.tooltipBorder, backgroundColor: chartColors.tooltipBg, color: chartColors.tooltipText, boxShadow: chartColors.tooltipShadow, fontSize: 12, backdropFilter: 'blur(12px)' }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="space-y-1.5">
            {byCategory.map((c, i) => (
              <button
                type="button"
                key={c.category}
                onClick={() => setDrill(c.category)}
                className="group w-full flex items-center gap-2.5 px-3 py-2 rounded-full transition-colors duration-mh-fast ease-mh hover:bg-[var(--glass-tint)] text-left"
              >
                <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: PALETTE[i % PALETTE.length] }} />
                <span className="flex-1 text-xs text-ink-500 truncate">{t(expenseCategoryKey(c.category))}</span>
                <span className="text-xs font-medium text-ink-700 tabular-nums">{formatCurrency(c.value)}</span>
                <ChevronRight size={12} strokeWidth={1.5} className="text-ink-300 transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="divide-y divide-bone-200 animate-fade-in">
          <p className="kicker pb-3">{t(expenseCategoryKey(drill))}</p>
          {drillExpenses.map(e => (
            <div key={e.id} className="py-2.5 flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-ink-700 truncate">{e.description}</p>
                {e.supplierName && <p className="text-[11px] text-ink-400 mt-0.5">{e.supplierName}</p>}
              </div>
              <p className="text-sm text-ink-700 font-medium flex-shrink-0 tabular-nums">{formatCurrency(e.amount)}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* ─── Cabeçalho de seção ───────────────────────────────────────────── */

function SectionHead({ icon, title, meta }: { icon: React.ReactNode; title: string; meta?: string }) {
  return (
    <div className="flex items-center gap-2.5 mb-4">
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-bone-100 text-ink-400">{icon}</span>
      <h3 className="font-display text-[20px] leading-tight tracking-[-0.015em] text-ink-700">{title}</h3>
      {meta ? <span className="mono-label ml-auto">{meta}</span> : null}
    </div>
  )
}
