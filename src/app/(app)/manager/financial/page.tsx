'use client'

/**
 * /manager/financial · centro financeiro do hotel.
 *
 * Refatorado em 2026-05-04: era mock useData() e dependia de
 * `expenseList, approvals, capexProjects, monthlyBudgetData,
 * monthlyTrendData` (tudo do template residencial Casa Coach).
 *
 * Agora 100% real:
 *   - expenses (lista + add inline)
 *   - purchase_approvals (aprovar/rejeitar)
 *   - capex_projects (lista + detalhe + add)
 *   - monthly_budgets (overview)
 *
 * Cross-data: cards de Overview cruzam expenses MTD vs budget MTD,
 * approvals pendentes, total CAPEX em andamento.
 */

import { useCallback, useMemo, useState } from 'react'
import {
  Receipt, TrendingUp, TrendingDown, Plus, Check, X, Building2,
  AlertCircle, Calendar, Clock, ChevronRight, FileText, Loader2, ScanLine,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { motion, useReducedMotion } from 'framer-motion'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { EmptyState } from '@/components/shared/EmptyState'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { ReceiptOcrModal } from '@/components/financial/ReceiptOcrModal'

type Expense = {
  id: string
  description: string
  amount: number
  category: string
  date: string
  supplier_name: string | null
  expense_type: string
  is_guest_related: boolean | null
  capex_project_id: string | null
  registered_by: string | null
  status: string
}

type Approval = {
  id: string
  description: string
  amount: number
  category: string
  requested_by_name: string | null
  status: string
  created_at: string
  notes: string | null
  approved_by: string | null
  approved_at: string | null
}

type CapexProject = {
  id: string
  name: string
  status: string
  total_budget: number
  start_date: string
  expected_end_date: string
  business_case: string | null
  payback_months: number | null
}

type Budget = {
  id: string
  year: number
  month: number
  total_budget: number
  total_spent: number
  status: string
}

const CATEGORIES = [
  'Alimentação', 'Limpeza', 'Manutenção', 'Lavanderia', 'Marketing',
  'Tecnologia', 'Recepção', 'Lavanderia', 'Energia', 'Água', 'Internet',
  'Seguros', 'Pessoal', 'Imposto', 'Outros',
]

function approvalStatusLabel(s: string, tt: Tt): string {
  switch (s) {
    case 'pending':  return tt('fin.approval.pending', 'Pendente')
    case 'approved': return tt('fin.approval.approved', 'Aprovada')
    case 'rejected': return tt('fin.approval.rejected', 'Rejeitada')
    default: return s
  }
}

const APPROVAL_STATUS_TONE: Record<string, string> = {
  pending:  'bg-clay-50 text-clay-600 border-clay-200',
  approved: 'bg-sage-50 text-sage-700 border-sage-200',
  rejected: 'bg-bone-100 text-ink-500 border-bone-200',
}

function capexStatusLabel(s: string, tt: Tt): string {
  switch (s) {
    case 'planning':    return tt('fin.capex.planning', 'Planejamento')
    case 'approved':    return tt('fin.capex.approved', 'Aprovado')
    case 'in_progress': return tt('fin.capex.in_progress', 'Em andamento')
    case 'completed':   return tt('fin.capex.completed', 'Concluído')
    case 'cancelled':   return tt('fin.capex.cancelled', 'Cancelado')
    case 'on_hold':     return tt('fin.capex.on_hold', 'Em espera')
    default: return s
  }
}

type Tt = (k: string, fallback: string) => string

const CAPEX_STATUS_TONE: Record<string, string> = {
  planning:    'bg-bone-100 text-ink-600 border-bone-200',
  approved:    'bg-sage-50 text-sage-700 border-sage-200',
  in_progress: 'bg-clay-50 text-clay-600 border-clay-200',
  completed:   'bg-sage-100 text-sage-700 border-sage-300',
  cancelled:   'bg-bone-100 text-ink-400 border-bone-200',
  on_hold:     'bg-bone-100 text-ink-500 border-bone-200',
}


function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

function fmtBRLShort(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `R$ ${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000)     return `R$ ${(v / 1_000).toFixed(1)}k`
  return fmtBRL(v)
}

type Tab = 'overview' | 'expenses' | 'approvals' | 'capex'

export default function ManagerFinancialPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [tab, setTab] = useState<Tab>('overview')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [approvals, setApprovals] = useState<Approval[]>([])
  const [capex, setCapex] = useState<CapexProject[]>([])
  const [budget, setBudget] = useState<Budget | null>(null)

  const [showExpense, setShowExpense] = useState(false)
  const [showCapex, setShowCapex] = useState(false)
  const [showReceipt, setShowReceipt] = useState(false)

  // Estável entre renders: sem isso `load` muda a cada render e o
  // usePageBootstrap refaz o fetch em loop (tela piscando no skeleton).
  const today = useMemo(() => new Date(), [])
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1).toISOString()
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 1).toISOString()

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [eRes, aRes, cRes, bRes] = await Promise.all([
        supabase.from('expenses')
          .select('*').eq('property_id', propertyId)
          .order('date', { ascending: false }).limit(100),
        supabase.from('purchase_approvals')
          .select('*').eq('property_id', propertyId)
          .order('created_at', { ascending: false }).limit(50),
        supabase.from('capex_projects')
          .select('*').eq('property_id', propertyId)
          .order('start_date', { ascending: false }),
        supabase.from('monthly_budgets')
          .select('*').eq('property_id', propertyId)
          .eq('year', today.getFullYear())
          .eq('month', today.getMonth() + 1)
          .maybeSingle(),
      ])
      if (eRes.data) setExpenses(eRes.data as Expense[])
      if (aRes.data) setApprovals(aRes.data as Approval[])
      if (cRes.data) setCapex(cRes.data as CapexProject[])
      if (bRes.data) setBudget(bRes.data as Budget)
    } finally {
      setLoading(false)
    }
  }, [propertyId, today])

  usePageBootstrap(load, setLoading)

  // ─── Cross-data summary ───
  const summary = useMemo(() => {
    const mtdExpenses = expenses
      .filter(e => e.date >= monthStart && e.date < monthEnd)
      .reduce((s, e) => s + Number(e.amount), 0)
    const pendingApprovals = approvals.filter(a => a.status === 'pending')
    const pendingValue = pendingApprovals.reduce((s, a) => s + Number(a.amount), 0)
    const activeCapex = capex.filter(p => p.status === 'in_progress' || p.status === 'approved')
    const capexBudgetTotal = activeCapex.reduce((s, p) => s + Number(p.total_budget), 0)
    const capexSpentTotal = expenses
      .filter(e => e.expense_type === 'capex' && e.capex_project_id !== null)
      .reduce((s, e) => s + Number(e.amount), 0)
    const guestRelated = expenses
      .filter(e => e.date >= monthStart && e.date < monthEnd && e.is_guest_related)
      .reduce((s, e) => s + Number(e.amount), 0)
    const budgetTotal = budget ? Number(budget.total_budget) : 0
    const budgetUsedPct = budgetTotal > 0 ? (mtdExpenses / budgetTotal) * 100 : 0
    return {
      mtdExpenses, pendingApprovals, pendingValue, activeCapex,
      capexBudgetTotal, capexSpentTotal, guestRelated, budgetTotal,
      budgetUsedPct,
    }
  }, [expenses, approvals, capex, budget, monthStart, monthEnd])

  // ─── Categoria breakdown (mês corrente) ───
  const byCategory = useMemo(() => {
    const map = new Map<string, number>()
    expenses
      .filter(e => e.date >= monthStart && e.date < monthEnd)
      .forEach(e => {
        map.set(e.category, (map.get(e.category) ?? 0) + Number(e.amount))
      })
    return Array.from(map.entries())
      .map(([category, total]) => ({ category, total }))
      .sort((a, b) => b.total - a.total)
  }, [expenses, monthStart, monthEnd])

  async function decideApproval(a: Approval, decision: 'approved' | 'rejected') {
    if (decision === 'rejected') {
      const ok = await confirm({
        title: tt('fin.rejectTitle', `Rejeitar "${a.description}"?`),
        description: tt('fin.rejectDesc', 'A solicitação fica registrada como rejeitada. Use pra negar pedidos fora de política.'),
        confirmLabel: tt('fin.rejectAction', 'Rejeitar'),
        variant: 'danger',
      })
      if (!ok) return
    }
    setBusy(a.id)
    const { error } = await supabase
      .from('purchase_approvals')
      .update({
        status: decision,
        approved_at: new Date().toISOString(),
      })
      .eq('id', a.id)
    setBusy(null)
    if (error) { toast.error(error.message); return }
    toast.success(decision === 'approved' ? tt('fin.approved', 'Aprovado') : tt('fin.rejected', 'Rejeitado'))
    await load()
  }

  const TABS = [
    { id: 'overview' as Tab,  label: tt('fin.tab.overview', 'Visão geral'), badge: undefined as number | undefined, badgeTone: undefined as 'alert' | undefined },
    { id: 'expenses' as Tab,  label: tt('fin.tab.expenses', 'Despesas'), badge: expenses.length, badgeTone: undefined },
    { id: 'approvals' as Tab, label: tt('fin.tab.approvals', 'Aprovações'), badge: summary.pendingApprovals.length, badgeTone: 'alert' as const },
    { id: 'capex' as Tab,     label: tt('fin.tab.capex', 'CAPEX'), badge: capex.length, badgeTone: undefined },
  ]

  return (
    <div className="page-enter">
      <Header title={tt('fin.title', 'Financeiro')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">
              {today.toLocaleDateString(getBcpLocaleNow(), { month: 'long', year: 'numeric' })} · financeiro
            </p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2">
              {tt('fin.title', 'Financeiro')}
            </h1>
            <p className="text-sm text-ink-400 mt-2">
              {tt('fin.subtitle', 'Despesas, aprovações e investimentos do hotel.')}
            </p>
          </div>
          {tab === 'expenses' && (
            <div className="flex gap-2 flex-wrap animate-fade-in">
              <button onClick={() => setShowReceipt(true)} className="cc-btn-secondary">
                <ScanLine size={14} strokeWidth={1.5} />
                {tt('fin.readReceipt', 'Ler recibo')}
              </button>
              <button onClick={() => setShowExpense(true)} className="cc-btn-primary">
                <Plus size={14} strokeWidth={1.5} />
                {tt('fin.newExpense', 'Nova despesa')}
              </button>
            </div>
          )}
          {tab === 'capex' && (
            <button onClick={() => setShowCapex(true)} className="cc-btn-primary animate-fade-in">
              <Plus size={14} strokeWidth={1.5} />
              {tt('fin.newCapex', 'Novo projeto CAPEX')}
            </button>
          )}
        </Reveal>

        {/* Tabs — pílula de vidro deslizante */}
        <Reveal delay={0.05}>
          <div className="glass-subtle rounded-full p-1 inline-flex items-center gap-1 max-w-full overflow-x-auto" role="tablist">
            {TABS.map(t => {
              const active = tab === t.id
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    'relative inline-flex items-center gap-1.5 px-4 py-2 text-[13px] rounded-full whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                    active ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700',
                  )}
                >
                  {active && (
                    <ActivePill layoutId="fin-tab-pill" className="mh-nav-pill" />
                  )}
                  <span className="relative inline-flex items-center gap-1.5">
                    {t.label}
                    {t.badge !== undefined && t.badge > 0 && (
                      <span className={cn(
                        'px-1.5 py-px rounded-full font-mono text-[10px] tabular-nums',
                        t.badgeTone === 'alert'
                          ? 'bg-clay-500 text-bone-50'
                          : active ? 'bg-sage-100 text-sage-700' : 'bg-bone-200 text-ink-500',
                      )}>
                        {t.badge}
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
          </div>
        </Reveal>

        {loading ? (
          <div className="space-y-4" aria-busy="true">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map(i => <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />)}
            </div>
            <div className="h-28 rounded-[20px] skeleton-shimmer" />
            <div className="h-64 rounded-[20px] skeleton-shimmer" />
            <p className="mono-label text-center">{tt('common.loading', 'Carregando…')}</p>
          </div>
        ) : (
          <div key={tab} className="animate-fade-in">
            {tab === 'overview' && (
              <OverviewTab summary={summary} byCategory={byCategory} budget={budget} tt={tt} />
            )}
            {tab === 'expenses' && (
              <ExpensesTab expenses={expenses} tt={tt} />
            )}
            {tab === 'approvals' && (
              <ApprovalsTab approvals={approvals} onDecide={decideApproval} busy={busy} tt={tt} />
            )}
            {tab === 'capex' && (
              <CapexTab projects={capex} expenses={expenses} tt={tt} />
            )}
          </div>
        )}

        <ReceiptOcrModal
          open={showReceipt}
          onClose={() => setShowReceipt(false)}
          onCreated={async () => { setShowReceipt(false); await load() }}
          propertyId={propertyId}
        />

        <NewExpenseModal
          open={showExpense}
          onClose={() => setShowExpense(false)}
          onAdded={async () => { setShowExpense(false); await load() }}
          propertyId={propertyId}
          registeredBy={currentUser?.id}
        />

        <NewCapexModal
          open={showCapex}
          onClose={() => setShowCapex(false)}
          onAdded={async () => { setShowCapex(false); await load() }}
          propertyId={propertyId}
        />

        <ConfirmHost />
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Tabs
// ─────────────────────────────────────────────────────────────────

const EASE_MH = [0.2, 0.8, 0.2, 1] as const

function GrowBar({ pct, className, delay = 0 }: { pct: number; className: string; delay?: number }) {
  const { mode } = useFx()
  const reduce = useReducedMotion()
  return (
    <motion.div
      className={cn('h-full rounded-full', className)}
      initial={mode === 'lite' || reduce ? false : { width: 0 }}
      animate={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
      transition={{ duration: 0.9, delay, ease: EASE_MH }}
    />
  )
}

function OverviewTab({
  summary, byCategory, budget, tt,
}: {
  summary: ReturnType<typeof useMemo<any>>
  byCategory: Array<{ category: string; total: number }>
  budget: Budget | null
  tt: Tt
}) {
  const over = summary.budgetUsedPct > 100
  const near = summary.budgetUsedPct > 85
  return (
    <div className="space-y-5">
      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label={tt('fin.kpi.mtdExpenses', 'Despesas MTD')} value={summary.mtdExpenses} format={fmtBRLShort} sub={budget ? `${summary.budgetUsedPct.toFixed(0)}% ${tt('fin.kpi.ofBudget', 'do budget')}` : tt('fin.kpi.noBudget', 'sem budget')} tone={over ? 'alert' : near ? 'attention' : 'default'} />
        <KpiCard label={tt('fin.kpi.approvals', 'Aprovações')} value={summary.pendingApprovals.length} sub={`${fmtBRLShort(summary.pendingValue)} ${tt('fin.kpi.awaiting', 'aguardando')}`} tone={summary.pendingApprovals.length > 0 ? 'attention' : 'ok'} />
        <KpiCard label={tt('fin.kpi.activeCapex', 'CAPEX ativos')} value={summary.activeCapex.length} sub={fmtBRLShort(summary.capexBudgetTotal)} />
        <KpiCard label={tt('fin.kpi.guestRelated', 'Hóspede-relacionado')} value={summary.guestRelated} format={fmtBRLShort} sub={tt('fin.kpi.guestPaidByHotel', 'MTD · pago pelo hotel')} tone="mute" />
      </div>

      {/* Budget bar */}
      {budget && (
        <Reveal delay={0.08}>
          <div className={cn('card-luxury p-5 md:p-6', over && '!border-status-alert-border')}>
            <div className="flex items-end justify-between mb-4 flex-wrap gap-3">
              <div>
                <p className="kicker">
                  {tt('fin.budget.monthBudget', 'Budget do mês')} · <span className="tabular-nums">{String(budget.month).padStart(2, '0')}/{budget.year}</span>
                </p>
                <p className="font-display text-[30px] md:text-[36px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">
                  <CountUp value={Number(summary.mtdExpenses) || 0} format={fmtBRL} />
                  <span className="text-ink-300 text-[20px] md:text-[22px]"> / {fmtBRL(Number(budget.total_budget))}</span>
                </p>
              </div>
              <span className={cn(
                'text-xs px-3 py-1 rounded-full border font-mono tabular-nums',
                over ? 'bg-status-alert-soft text-status-alert-text border-status-alert-border'
                  : near ? 'bg-status-attention-soft text-status-attention-text border-status-attention-border'
                  : 'bg-status-ready-soft text-status-ready-text border-status-ready-border',
              )}>
                {summary.budgetUsedPct.toFixed(1)}% {tt('fin.budget.used', 'usado')}
              </span>
            </div>
            <div className="h-2 bg-bone-200 rounded-full overflow-hidden">
              <GrowBar
                pct={summary.budgetUsedPct}
                className={over ? 'bg-alert-soft' : near ? 'bg-clay-400' : 'bg-gradient-to-r from-sage-500 to-sage-400'}
                delay={0.2}
              />
            </div>
          </div>
        </Reveal>
      )}

      {/* Por categoria */}
      {byCategory.length > 0 ? (
        <Reveal delay={0.14}>
          <div className="card-luxury p-5 md:p-6">
            <div className="flex items-baseline justify-between mb-5">
              <h2 className="font-display text-xl text-ink-700">
                {tt('fin.byCategory', 'Despesas do mês por categoria')}
              </h2>
              <span className="mono-label">{byCategory.length} categorias</span>
            </div>
            <div className="space-y-3">
              {byCategory.slice(0, 8).map((c, i) => {
                const pct = summary.mtdExpenses > 0 ? (c.total / summary.mtdExpenses) * 100 : 0
                return (
                  <div key={c.category} className="grid grid-cols-[minmax(0,8rem)_1fr_auto_auto] items-center gap-3">
                    <span className="text-sm text-ink-700 truncate">{c.category}</span>
                    <div className="h-1.5 bg-bone-200 rounded-full overflow-hidden">
                      <GrowBar pct={pct} className="bg-sage-400" delay={0.15 + i * 0.05} />
                    </div>
                    <span className="font-mono text-[12px] text-ink-700 tabular-nums w-24 text-right">
                      {fmtBRL(c.total)}
                    </span>
                    <span className="font-mono text-[10px] text-ink-400 tabular-nums w-10 text-right">
                      {pct.toFixed(0)}%
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </Reveal>
      ) : (
        <div className="card-luxury">
          <EmptyState title="Sem despesas neste mês." meta="as categorias aparecem com o primeiro lançamento" className="py-12" />
        </div>
      )}
    </div>
  )
}

function ExpensesTab({ expenses, tt }: { expenses: Expense[]; tt: Tt }) {
  if (expenses.length === 0) {
    return (
      <div className="card-luxury">
        <EmptyState
          icon={<Receipt size={28} strokeWidth={1.5} />}
          title={tt('fin.expenses.empty', 'Nenhuma despesa registrada.')}
          description={tt('fin.expenses.emptyHint', 'Clique em "Nova despesa" pra adicionar a primeira.')}
        />
      </div>
    )
  }
  const TH = 'px-4 py-2.5 text-left font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap'
  return (
    <div className="card-luxury overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead className="border-b border-cc-border">
            <tr>
              <th className={cn(TH, 'w-[110px]')}>Data</th>
              <th className={TH}>Descrição</th>
              <th className={cn(TH, 'hidden md:table-cell')}>Categoria</th>
              <th className={cn(TH, 'hidden lg:table-cell')}>Fornecedor</th>
              <th className={cn(TH, 'text-right')}>Valor</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-cc-border">
            {expenses.slice(0, 50).map(e => (
              <tr key={e.id}>
                <td className="px-4 py-3 font-mono text-[12px] text-ink-400 tabular-nums whitespace-nowrap">
                  {new Date(e.date).toLocaleDateString(getBcpLocaleNow())}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-ink-700">{e.description}</span>
                    {e.is_guest_related && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full border border-clay-200 bg-clay-50 text-clay-600">
                        {tt('fin.expenses.guestTag', 'hóspede')}
                      </span>
                    )}
                    {e.expense_type === 'capex' && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full border border-sage-200 bg-sage-50 text-sage-700">
                        CAPEX
                      </span>
                    )}
                  </div>
                  <div className="md:hidden mono-label mt-0.5">{e.category}</div>
                </td>
                <td className="px-4 py-3 hidden md:table-cell text-ink-500">{e.category}</td>
                <td className="px-4 py-3 hidden lg:table-cell text-ink-500 truncate max-w-[220px]">{e.supplier_name ?? '—'}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-ink-700 whitespace-nowrap">
                  {fmtBRL(Number(e.amount))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ApprovalsTab({
  approvals, onDecide, busy, tt,
}: {
  approvals: Approval[]
  onDecide: (a: Approval, d: 'approved' | 'rejected') => void
  busy: string | null
  tt: Tt
}) {
  const pending = approvals.filter(a => a.status === 'pending')
  const decided = approvals.filter(a => a.status !== 'pending').slice(0, 20)

  return (
    <div className="space-y-6">
      {pending.length > 0 && (
        <section>
          <h2 className="kicker mb-3">
            {tt('fin.approvals.pending', 'Pendentes')} · {pending.length}
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {pending.map(a => (
              <div key={a.id} className={cn('card-luxury p-5 flex flex-col transition-opacity duration-mh-base ease-mh', busy === a.id && 'opacity-50')}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-[15px] text-ink-700 font-medium">{a.description}</p>
                    <div className="font-mono text-[11px] text-ink-400 mt-1 flex items-center gap-1.5 flex-wrap">
                      <span>{a.category}</span>
                      <span>·</span>
                      <span className="tabular-nums">{new Date(a.created_at).toLocaleDateString(getBcpLocaleNow())}</span>
                      {a.requested_by_name && <><span>·</span><span>{a.requested_by_name}</span></>}
                    </div>
                    {a.notes && (
                      <p className="text-[12px] text-ink-500 italic mt-2">{a.notes}</p>
                    )}
                  </div>
                  <p className="font-display text-[24px] leading-none text-ink-700 tabular-nums whitespace-nowrap">
                    {fmtBRL(Number(a.amount))}
                  </p>
                </div>
                <div className="flex justify-end gap-2 mt-4 pt-4 border-t border-cc-border">
                  <button
                    onClick={() => onDecide(a, 'rejected')}
                    disabled={busy !== null}
                    className="cc-btn-ghost !px-3 !py-1.5 !text-xs hover:!text-alert-soft"
                  >
                    <X size={12} strokeWidth={1.5} />
                    {tt('fin.approvals.reject', 'Rejeitar')}
                  </button>
                  <button
                    onClick={() => onDecide(a, 'approved')}
                    disabled={busy !== null}
                    className="text-xs px-3.5 py-1.5 rounded-full bg-sage-500 hover:bg-sage-600 text-bone-50 tap-press disabled:opacity-50 transition-colors duration-mh-fast ease-mh inline-flex items-center gap-1"
                  >
                    {busy === a.id ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> : <Check size={12} strokeWidth={1.5} />}
                    {tt('fin.approvals.approve', 'Aprovar')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {decided.length > 0 && (
        <section>
          <h2 className="kicker mb-3">
            {tt('fin.approvals.history', 'Histórico')} · {decided.length}
          </h2>
          <div className="card-luxury divide-y divide-cc-border overflow-hidden">
            {decided.map(a => (
              <div key={a.id} className="px-4 py-3 flex items-center gap-3">
                <span className={cn(
                  'text-[10px] px-2 py-0.5 rounded-full border whitespace-nowrap',
                  APPROVAL_STATUS_TONE[a.status],
                )}>
                  {approvalStatusLabel(a.status, tt)}
                </span>
                <span className="text-sm text-ink-700 flex-1 truncate">{a.description}</span>
                <span className="hidden sm:inline font-mono text-[11px] text-ink-400 tabular-nums">
                  {new Date(a.created_at).toLocaleDateString(getBcpLocaleNow())}
                </span>
                <span className="font-mono tabular-nums text-sm text-ink-500 whitespace-nowrap">
                  {fmtBRL(Number(a.amount))}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {approvals.length === 0 && (
        <div className="card-luxury">
          <EmptyState
            icon={<Check size={28} strokeWidth={1.5} />}
            title={tt('fin.approvals.empty', 'Nenhuma aprovação pendente.')}
            description={tt('fin.approvals.emptyHint', 'Quando algum membro pedir compra, aparece aqui.')}
          />
        </div>
      )}
    </div>
  )
}

function CapexTab({
  projects, expenses, tt,
}: { projects: CapexProject[]; expenses: Expense[]; tt: Tt }) {
  if (projects.length === 0) {
    return (
      <div className="card-luxury">
        <EmptyState
          icon={<Building2 size={28} strokeWidth={1.5} />}
          title={tt('fin.capex.empty', 'Nenhum projeto CAPEX.')}
          description={tt('fin.capex.emptyHint', 'Adicione projetos de investimento (reforma, equipamentos, etc).')}
        />
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {projects.map((p, i) => {
        const realized = expenses
          .filter(e => e.capex_project_id === p.id)
          .reduce((s, e) => s + Number(e.amount), 0)
        const pct = Number(p.total_budget) > 0 ? (realized / Number(p.total_budget)) * 100 : 0
        const overrun = pct > 100
        return (
          <div key={p.id} className={cn('card-luxury p-5 hover-lift', overrun && '!border-status-alert-border')}>
            <div className="flex items-start justify-between gap-2 mb-3">
              <div className="flex-1 min-w-0">
                <p className="font-display text-xl text-ink-700 truncate">{p.name}</p>
                <p className="font-mono text-[11px] text-ink-400 mt-1 tabular-nums">
                  {new Date(p.start_date).toLocaleDateString(getBcpLocaleNow(), { month: 'short', year: 'numeric' })}
                  {' → '}
                  {new Date(p.expected_end_date).toLocaleDateString(getBcpLocaleNow(), { month: 'short', year: 'numeric' })}
                </p>
              </div>
              <span className={cn(
                'text-[10px] px-2 py-0.5 rounded-full border whitespace-nowrap',
                CAPEX_STATUS_TONE[p.status] ?? 'bg-bone-100 text-ink-500 border-bone-200',
              )}>
                {capexStatusLabel(p.status, tt)}
              </span>
            </div>
            <div className="flex items-baseline justify-between mb-2">
              <span className="font-mono text-[13px] text-ink-700 font-medium tabular-nums">
                {fmtBRLShort(realized)} <span className="text-ink-300">/ {fmtBRLShort(Number(p.total_budget))}</span>
              </span>
              <span className={cn('font-mono text-[11px] tabular-nums', overrun ? 'text-status-alert-text' : 'text-ink-400')}>{pct.toFixed(0)}%</span>
            </div>
            <div className="h-1.5 bg-bone-200 rounded-full overflow-hidden">
              <GrowBar
                pct={pct}
                className={overrun ? 'bg-alert-soft' : pct >= 100 ? 'bg-sage-500' : 'bg-sage-400'}
                delay={0.1 + i * 0.05}
              />
            </div>
            {p.business_case && (
              <p className="text-[13px] text-ink-500 mt-4 line-clamp-2">{p.business_case}</p>
            )}
            {p.payback_months && (
              <p className="mono-label mt-2">
                {tt('fin.capex.payback', 'Payback')} · {p.payback_months} {tt('fin.capex.months', 'meses')}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// KPI Card
// ─────────────────────────────────────────────────────────────────

function KpiCard({
  label, value, format, sub, tone = 'default',
}: {
  label: string
  value: number
  format?: (n: number) => string
  sub?: string
  tone?: 'default' | 'ok' | 'attention' | 'alert' | 'mute'
}) {
  const cls = tone === 'alert' ? 'text-status-alert-text'
    : tone === 'attention' ? 'text-clay-600'
    : tone === 'ok' ? 'text-sage-700'
    : tone === 'mute' ? 'text-ink-500'
    : 'text-ink-700'
  return (
    <div className={cn('card-luxury p-4 md:p-5', tone === 'alert' && '!border-status-alert-border')}>
      <p className="kicker !text-[10px]">{label}</p>
      <CountUp
        value={Number(value) || 0}
        format={format}
        className={cn('block font-display text-[26px] md:text-[30px] leading-none mt-2.5 tabular-nums tracking-[-0.015em]', cls)}
      />
      {sub && <p className="font-mono text-[11px] text-ink-400 mt-2">{sub}</p>}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Modals
// ─────────────────────────────────────────────────────────────────

function NewExpenseModal({
  open, onClose, onAdded, propertyId, registeredBy,
}: { open: boolean; onClose: () => void; onAdded: () => void; propertyId: string | undefined; registeredBy?: string }) {
  const { tt } = useTheme()
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState(CATEGORIES[0])
  const [supplier, setSupplier] = useState('')
  const [isGuestRelated, setIsGuestRelated] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!description.trim() || !amount) {
      toast.error(tt('fin.fillRequired', 'Preencha descrição e valor'))
      return
    }
    if (!propertyId) return
    setBusy(true)
    const id = `exp-${Date.now()}`
    const { error } = await supabase.from('expenses').insert({
      id,
      property_id: propertyId,
      description: description.trim(),
      amount: parseFloat(amount) || 0,
      category,
      supplier_name: supplier.trim() || null,
      is_guest_related: isGuestRelated,
      expense_type: 'opex',
      status: 'registered',
      registered_by: registeredBy || 'system',
      date: new Date().toISOString(),
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('fin.expenseAdded', 'Despesa registrada'))
    setDescription(''); setAmount(''); setSupplier(''); setIsGuestRelated(false)
    onAdded()
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={tt('fin.newExpense', 'Nova despesa')}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="cc-btn-ghost">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !description.trim() || !amount}
            className="cc-btn-primary"
          >
            {busy ? tt('common.saving', 'Salvando…') : tt('common.add', 'Adicionar')}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label={tt('fin.description', 'Descrição')}>
          <input
            type="text"
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder={tt('fin.descPlaceholder', 'Ex: Detergente concentrado 5L')}
            autoFocus
            className="input !py-2.5 !text-sm"
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tt('fin.amount', 'Valor (R$)')}>
            <input
              type="number"
              step="0.01"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              placeholder="0,00"
              className="input !py-2.5 !text-sm font-mono tabular-nums"
            />
          </Field>
          <Field label={tt('fin.category', 'Categoria')}>
            <select
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="input !py-2.5 !text-sm"
            >
              {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
        </div>
        <Field label={tt('fin.supplier', 'Fornecedor (opcional)')}>
          <input
            type="text"
            value={supplier}
            onChange={e => setSupplier(e.target.value)}
            placeholder={tt('fin.supplierPlaceholder', 'Nome do fornecedor')}
            className="input !py-2.5 !text-sm"
          />
        </Field>
        <label className="flex items-start gap-2.5 rounded-[14px] bg-bone-100 px-3 py-2.5 text-sm text-ink-600 cursor-pointer">
          <input
            type="checkbox"
            checked={isGuestRelated}
            onChange={e => setIsGuestRelated(e.target.checked)}
            className="mt-0.5 rounded accent-clay-500"
          />
          <span>{tt('fin.guestRelatedLong', 'Hóspede-relacionado (cortesia, presente, reembolso)')}</span>
        </label>
      </div>
    </Modal>
  )
}

function NewCapexModal({
  open, onClose, onAdded, propertyId,
}: { open: boolean; onClose: () => void; onAdded: () => void; propertyId: string | undefined }) {
  const { tt } = useTheme()
  const [name, setName] = useState('')
  const [budget, setBudget] = useState('')
  const [businessCase, setBusinessCase] = useState('')
  const [paybackMonths, setPaybackMonths] = useState('')
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10))
  const [endDate, setEndDate] = useState(() => {
    const d = new Date()
    d.setMonth(d.getMonth() + 6)
    return d.toISOString().slice(0, 10)
  })
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!name.trim() || !budget) {
      toast.error(tt('fin.fillRequiredCapex', 'Preencha nome e budget'))
      return
    }
    if (!propertyId) return
    setBusy(true)
    const id = `capex-${Date.now()}`
    const { error } = await supabase.from('capex_projects').insert({
      id,
      property_id: propertyId,
      name: name.trim(),
      total_budget: parseFloat(budget) || 0,
      start_date: startDate,
      expected_end_date: endDate,
      business_case: businessCase.trim() || null,
      payback_months: paybackMonths ? parseInt(paybackMonths) : null,
      status: 'planning',
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success(tt('fin.capexAdded', 'Projeto criado'))
    setName(''); setBudget(''); setBusinessCase(''); setPaybackMonths('')
    onAdded()
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={tt('fin.newCapex', 'Novo projeto CAPEX')}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="cc-btn-ghost">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !name.trim() || !budget}
            className="cc-btn-primary"
          >
            {busy ? tt('common.saving', 'Salvando…') : tt('fin.capexCreate', 'Criar projeto')}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label={tt('fin.capexNameLabel', 'Nome do projeto')}>
          <input type="text" value={name} onChange={e => setName(e.target.value)}
            placeholder={tt('fin.capexNamePlaceholder', 'Ex: Reforma da piscina')} autoFocus
            className="input !py-2.5 !text-sm" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tt('fin.capexBudgetLabel', 'Budget total (R$)')}>
            <input type="number" step="0.01" value={budget} onChange={e => setBudget(e.target.value)}
              placeholder="0,00" className="input !py-2.5 !text-sm font-mono tabular-nums" />
          </Field>
          <Field label={tt('fin.capexPaybackLabel', 'Payback (meses)')}>
            <input type="number" value={paybackMonths} onChange={e => setPaybackMonths(e.target.value)}
              placeholder={tt('fin.capexPaybackPlaceholder', 'Ex: 24')} className="input !py-2.5 !text-sm" />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tt('fin.capexStartLabel', 'Início')}>
            <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
              className="input !py-2.5 !text-sm font-mono tabular-nums" />
          </Field>
          <Field label={tt('fin.capexEndLabel', 'Previsão de término')}>
            <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)}
              className="input !py-2.5 !text-sm font-mono tabular-nums" />
          </Field>
        </div>
        <Field label={tt('fin.businessCaseLabel', 'Business case (opcional)')}>
          <textarea value={businessCase} onChange={e => setBusinessCase(e.target.value)}
            rows={3} placeholder={tt('fin.businessCasePlaceholder', 'Por que esse investimento? Que retorno esperado?')}
            className="input !py-2.5 !text-sm resize-none" />
        </Field>
      </div>
    </Modal>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="cc-label">{label}</span>
      {children}
    </label>
  )
}

/** Pílula ativa que desliza entre abas (sem animação em FX lite / reduced motion). */
function ActivePill({ layoutId, className }: { layoutId: string; className: string }) {
  const { mode } = useFx()
  const reduce = useReducedMotion()
  return (
    <motion.span
      layoutId={layoutId}
      className={`absolute inset-0 rounded-full ${className}`}
      transition={mode === 'lite' || reduce ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
    />
  )
}
