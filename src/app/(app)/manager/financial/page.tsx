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
  AlertCircle, Calendar, Clock, ChevronRight, FileText,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { cn, getBcpLocaleNow } from '@/lib/utils'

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
  pending:  'bg-clay-50 text-clay-700 border-clay-200',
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
  in_progress: 'bg-clay-50 text-clay-700 border-clay-200',
  completed:   'bg-sage-100 text-sage-800 border-sage-300',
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

  const today = new Date()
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

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('fin.title', 'Financeiro')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-5 animate-fade-in">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[28px] md:text-[36px]">
              {tt('fin.title', 'Financeiro')}
            </h1>
            <p className="text-sm text-ink-500 mt-1">
              {tt('fin.subtitle', 'Despesas, aprovações e investimentos do hotel.')}
            </p>
          </div>
          {tab === 'expenses' && (
            <button
              onClick={() => setShowExpense(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full tap-press"
            >
              <Plus size={14} strokeWidth={1.5} />
              {tt('fin.newExpense', 'Nova despesa')}
            </button>
          )}
          {tab === 'capex' && (
            <button
              onClick={() => setShowCapex(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full tap-press"
            >
              <Plus size={14} strokeWidth={1.5} />
              {tt('fin.newCapex', 'Novo projeto CAPEX')}
            </button>
          )}
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 p-1 bg-bone-100 rounded-full w-max max-w-full overflow-x-auto">
          {([
            { id: 'overview' as Tab,  label: tt('fin.tab.overview', 'Visão geral') },
            { id: 'expenses' as Tab,  label: tt('fin.tab.expenses', 'Despesas'), badge: expenses.length },
            { id: 'approvals' as Tab, label: tt('fin.tab.approvals', 'Aprovações'), badge: summary.pendingApprovals.length, badgeTone: 'alert' as const },
            { id: 'capex' as Tab,     label: tt('fin.tab.capex', 'CAPEX'), badge: capex.length },
          ]).map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-full transition-all whitespace-nowrap',
                tab === t.id ? 'bg-white shadow-sm text-ink-700 font-medium' : 'text-ink-500 hover:text-ink-700',
              )}
            >
              {t.label}
              {t.badge !== undefined && t.badge > 0 && (
                <span className={cn(
                  'px-1.5 py-0.5 rounded-full text-[10px] tabular-nums',
                  t.badgeTone === 'alert'
                    ? 'bg-clay-100 text-clay-700'
                    : tab === t.id ? 'bg-sage-100 text-sage-700' : 'bg-bone-100 text-ink-500',
                )}>
                  {t.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="card-luxury p-12 text-center text-sm text-ink-400">
            {tt('common.loading', 'Carregando…')}
          </div>
        ) : (
          <>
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
          </>
        )}

        <NewExpenseModal
          open={showExpense}
          onClose={() => setShowExpense(false)}
          onAdded={async () => { setShowExpense(false); await load() }}
          propertyId={propertyId}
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

function OverviewTab({
  summary, byCategory, budget, tt,
}: {
  summary: ReturnType<typeof useMemo<any>>
  byCategory: Array<{ category: string; total: number }>
  budget: Budget | null
  tt: Tt
}) {
  return (
    <div className="space-y-5 animate-slide-up">
      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 stagger-in">
        <KpiCard label={tt('fin.kpi.mtdExpenses', 'Despesas MTD')} value={fmtBRLShort(summary.mtdExpenses)} sub={budget ? `${summary.budgetUsedPct.toFixed(0)}% ${tt('fin.kpi.ofBudget', 'do budget')}` : tt('fin.kpi.noBudget', 'sem budget')} tone={summary.budgetUsedPct > 100 ? 'alert' : summary.budgetUsedPct > 85 ? 'attention' : 'mute'} />
        <KpiCard label={tt('fin.kpi.approvals', 'Aprovações')} value={summary.pendingApprovals.length} sub={`${fmtBRLShort(summary.pendingValue)} ${tt('fin.kpi.awaiting', 'aguardando')}`} tone={summary.pendingApprovals.length > 0 ? 'attention' : 'ok'} />
        <KpiCard label={tt('fin.kpi.activeCapex', 'CAPEX ativos')} value={summary.activeCapex.length} sub={fmtBRLShort(summary.capexBudgetTotal)} />
        <KpiCard label={tt('fin.kpi.guestRelated', 'Hóspede-relacionado')} value={fmtBRLShort(summary.guestRelated)} sub={tt('fin.kpi.guestPaidByHotel', 'MTD · pago pelo hotel')} tone="mute" />
      </div>

      {/* Budget bar */}
      {budget && (
        <div className="card-luxury p-5">
          <div className="flex items-end justify-between mb-3 flex-wrap gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium">
                {tt('fin.budget.monthBudget', 'Budget do mês')} {budget.month}/{budget.year}
              </p>
              <p className="font-display text-2xl text-ink-700 mt-1 tabular-nums">
                {fmtBRL(summary.mtdExpenses)} <span className="text-ink-400">/ {fmtBRL(Number(budget.total_budget))}</span>
              </p>
            </div>
            <span className={cn(
              'text-xs px-3 py-1 rounded-full tabular-nums',
              summary.budgetUsedPct > 100 ? 'bg-clay-50 text-clay-700' :
              summary.budgetUsedPct > 85 ? 'bg-clay-50 text-clay-600' : 'bg-sage-50 text-sage-700',
            )}>
              {summary.budgetUsedPct.toFixed(1)}% {tt('fin.budget.used', 'usado')}
            </span>
          </div>
          <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
            <div
              className={cn(
                'h-full transition-all duration-700',
                summary.budgetUsedPct > 100 ? 'bg-clay-500' :
                summary.budgetUsedPct > 85 ? 'bg-clay-400' : 'bg-sage-500',
              )}
              style={{ width: `${Math.min(100, summary.budgetUsedPct)}%` }}
            />
          </div>
        </div>
      )}

      {/* Por categoria */}
      {byCategory.length > 0 && (
        <div className="card-luxury p-5">
          <p className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-4">
            {tt('fin.byCategory', 'Despesas do mês por categoria')}
          </p>
          <div className="space-y-2">
            {byCategory.slice(0, 8).map((c, i) => {
              const pct = (c.total / summary.mtdExpenses) * 100
              return (
                <div key={c.category} className="flex items-center gap-3">
                  <span className="text-sm text-ink-700 w-32 truncate">{c.category}</span>
                  <div className="flex-1 h-2 bg-bone-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-sage-500 transition-all duration-500"
                      style={{ width: `${pct}%`, animationDelay: `${i * 50}ms` }}
                    />
                  </div>
                  <span className="text-xs text-ink-700 tabular-nums w-24 text-right">
                    {fmtBRL(c.total)}
                  </span>
                  <span className="text-[10px] text-ink-400 tabular-nums w-12 text-right">
                    {pct.toFixed(0)}%
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

function ExpensesTab({ expenses, tt }: { expenses: Expense[]; tt: Tt }) {
  if (expenses.length === 0) {
    return (
      <div className="card-luxury p-12 text-center">
        <Receipt size={28} strokeWidth={1.5} className="mx-auto text-ink-300 mb-3" />
        <p className="text-sm text-ink-700 font-medium">{tt('fin.expenses.empty', 'Nenhuma despesa registrada.')}</p>
        <p className="text-xs text-ink-500 mt-1">{tt('fin.expenses.emptyHint', 'Clique em "Nova despesa" pra adicionar a primeira.')}</p>
      </div>
    )
  }
  return (
    <div className="card-luxury divide-y divide-bone-100 animate-slide-up">
      {expenses.slice(0, 50).map(e => (
        <div key={e.id} className="p-4 flex items-start gap-3">
          <Receipt size={14} strokeWidth={1.5} className="text-ink-400 flex-shrink-0 mt-1" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="text-sm text-ink-700 font-medium truncate">{e.description}</p>
              <p className="font-mono tabular-nums text-sm text-ink-700">{fmtBRL(Number(e.amount))}</p>
            </div>
            <div className="flex items-center gap-2 mt-1 text-[11px] text-ink-500 flex-wrap">
              <span>{e.category}</span>
              <span>·</span>
              <span className="font-mono tabular-nums">{new Date(e.date).toLocaleDateString(getBcpLocaleNow())}</span>
              {e.supplier_name && <><span>·</span><span>{e.supplier_name}</span></>}
              {e.is_guest_related && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-clay-50 text-clay-700">
                  {tt('fin.expenses.guestTag', 'hóspede')}
                </span>
              )}
              {e.expense_type === 'capex' && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-sage-50 text-sage-700">
                  CAPEX
                </span>
              )}
            </div>
          </div>
        </div>
      ))}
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
    <div className="space-y-5 animate-slide-up">
      {pending.length > 0 && (
        <div>
          <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-2">
            {tt('fin.approvals.pending', 'Pendentes')} ({pending.length})
          </h2>
          <div className="card-luxury divide-y divide-bone-100">
            {pending.map(a => (
              <div key={a.id} className={cn('p-4', busy === a.id && 'opacity-50')}>
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-ink-700 font-medium">{a.description}</p>
                    <div className="text-[11px] text-ink-500 mt-1 flex items-center gap-2 flex-wrap">
                      <span>{a.category}</span>
                      <span>·</span>
                      <span className="font-mono">{new Date(a.created_at).toLocaleDateString(getBcpLocaleNow())}</span>
                      {a.requested_by_name && <><span>·</span><span>{a.requested_by_name}</span></>}
                    </div>
                    {a.notes && (
                      <p className="text-[11px] text-ink-400 italic mt-1">{a.notes}</p>
                    )}
                  </div>
                  <p className="font-display text-xl text-ink-700 tabular-nums">
                    {fmtBRL(Number(a.amount))}
                  </p>
                </div>
                <div className="flex justify-end gap-2 mt-3">
                  <button
                    onClick={() => onDecide(a, 'rejected')}
                    disabled={busy !== null}
                    className="text-xs px-3 py-1.5 rounded-full border border-bone-200 hover:border-clay-300 hover:bg-clay-50 hover:text-clay-700 text-ink-500 disabled:opacity-50 transition-colors tap-press inline-flex items-center gap-1"
                  >
                    <X size={12} strokeWidth={1.5} />
                    {tt('fin.approvals.reject', 'Rejeitar')}
                  </button>
                  <button
                    onClick={() => onDecide(a, 'approved')}
                    disabled={busy !== null}
                    className="text-xs px-3 py-1.5 rounded-full bg-sage-500 hover:bg-sage-600 text-white disabled:opacity-50 transition-colors tap-press inline-flex items-center gap-1"
                  >
                    <Check size={12} strokeWidth={1.5} />
                    {tt('fin.approvals.approve', 'Aprovar')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {decided.length > 0 && (
        <div>
          <h2 className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-2">
            {tt('fin.approvals.history', 'Histórico')}
          </h2>
          <div className="card-luxury divide-y divide-bone-100">
            {decided.map(a => (
              <div key={a.id} className="p-4 flex items-center gap-3 opacity-80">
                <span className={cn(
                  'text-[10px] px-2 py-0.5 rounded-full border',
                  APPROVAL_STATUS_TONE[a.status],
                )}>
                  {approvalStatusLabel(a.status, tt)}
                </span>
                <span className="text-sm text-ink-700 flex-1 truncate">{a.description}</span>
                <span className="font-mono tabular-nums text-sm text-ink-500">
                  {fmtBRL(Number(a.amount))}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {approvals.length === 0 && (
        <div className="card-luxury p-12 text-center">
          <Check size={28} strokeWidth={1.5} className="mx-auto text-sage-500 mb-3" />
          <p className="text-sm text-ink-700 font-medium">{tt('fin.approvals.empty', 'Nenhuma aprovação pendente.')}</p>
          <p className="text-xs text-ink-500 mt-1">{tt('fin.approvals.emptyHint', 'Quando algum membro pedir compra, aparece aqui.')}</p>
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
      <div className="card-luxury p-12 text-center">
        <Building2 size={28} strokeWidth={1.5} className="mx-auto text-ink-300 mb-3" />
        <p className="text-sm text-ink-700 font-medium">{tt('fin.capex.empty', 'Nenhum projeto CAPEX.')}</p>
        <p className="text-xs text-ink-500 mt-1">{tt('fin.capex.emptyHint', 'Adicione projetos de investimento (reforma, equipamentos, etc).')}</p>
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 stagger-in">
      {projects.map(p => {
        const realized = expenses
          .filter(e => e.capex_project_id === p.id)
          .reduce((s, e) => s + Number(e.amount), 0)
        const pct = Number(p.total_budget) > 0 ? (realized / Number(p.total_budget)) * 100 : 0
        return (
          <div key={p.id} className="card-luxury p-4 hover-lift">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="flex-1 min-w-0">
                <p className="font-display text-base text-ink-700 truncate">{p.name}</p>
                <p className="text-[11px] text-ink-500 mt-0.5">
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
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-ink-700 font-medium tabular-nums">
                {fmtBRLShort(realized)} <span className="text-ink-400">/ {fmtBRLShort(Number(p.total_budget))}</span>
              </span>
              <span className="text-[11px] text-ink-500 tabular-nums">{pct.toFixed(0)}%</span>
            </div>
            <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden">
              <div
                className={cn(
                  'h-full transition-all duration-500',
                  pct > 100 ? 'bg-clay-400' : pct >= 100 ? 'bg-sage-500' : 'bg-sage-300',
                )}
                style={{ width: `${Math.min(100, pct)}%` }}
              />
            </div>
            {p.business_case && (
              <p className="text-[11px] text-ink-500 mt-3 line-clamp-2">{p.business_case}</p>
            )}
            {p.payback_months && (
              <p className="text-[11px] text-ink-400 mt-1">
                {tt('fin.capex.payback', 'Payback')}: {p.payback_months} {tt('fin.capex.months', 'meses')}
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
  label, value, sub, tone = 'default',
}: {
  label: string
  value: string | number
  sub?: string
  tone?: 'default' | 'ok' | 'attention' | 'alert' | 'mute'
}) {
  const cls = tone === 'alert' ? 'text-clay-700'
    : tone === 'attention' ? 'text-clay-500'
    : tone === 'ok' ? 'text-sage-700'
    : tone === 'mute' ? 'text-ink-400'
    : 'text-ink-700'
  return (
    <div className="card-luxury p-4 hover-lift">
      <p className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium">{label}</p>
      <p className={cn('font-display text-2xl mt-1 tabular-nums', cls)}>{value}</p>
      {sub && <p className="text-[11px] text-ink-400 mt-0.5">{sub}</p>}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Modals
// ─────────────────────────────────────────────────────────────────

function NewExpenseModal({
  open, onClose, onAdded, propertyId,
}: { open: boolean; onClose: () => void; onAdded: () => void; propertyId: string | undefined }) {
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
          <button onClick={onClose} disabled={busy} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700 disabled:opacity-50">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !description.trim() || !amount}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50 transition-all"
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
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 outline-none"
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
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 outline-none font-mono tabular-nums"
            />
          </Field>
          <Field label={tt('fin.category', 'Categoria')}>
            <select
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 outline-none"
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
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 outline-none"
          />
        </Field>
        <label className="inline-flex items-center gap-2 text-sm text-ink-600">
          <input
            type="checkbox"
            checked={isGuestRelated}
            onChange={e => setIsGuestRelated(e.target.checked)}
            className="rounded"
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
          <button onClick={onClose} disabled={busy} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700 disabled:opacity-50">
            {tt('common.cancel', 'Cancelar')}
          </button>
          <button
            onClick={submit}
            disabled={busy || !name.trim() || !budget}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50"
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
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tt('fin.capexBudgetLabel', 'Budget total (R$)')}>
            <input type="number" step="0.01" value={budget} onChange={e => setBudget(e.target.value)}
              placeholder="0,00" className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 font-mono" />
          </Field>
          <Field label={tt('fin.capexPaybackLabel', 'Payback (meses)')}>
            <input type="number" value={paybackMonths} onChange={e => setPaybackMonths(e.target.value)}
              placeholder={tt('fin.capexPaybackPlaceholder', 'Ex: 24')} className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200" />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tt('fin.capexStartLabel', 'Início')}>
            <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 font-mono" />
          </Field>
          <Field label={tt('fin.capexEndLabel', 'Previsão de término')}>
            <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 font-mono" />
          </Field>
        </div>
        <Field label={tt('fin.businessCaseLabel', 'Business case (opcional)')}>
          <textarea value={businessCase} onChange={e => setBusinessCase(e.target.value)}
            rows={3} placeholder={tt('fin.businessCasePlaceholder', 'Por que esse investimento? Que retorno esperado?')}
            className="w-full px-3 py-2 text-sm rounded-lg bg-bone-50 border border-bone-200 resize-none" />
        </Field>
      </div>
    </Modal>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium mb-1.5 block">{label}</span>
      {children}
    </label>
  )
}
