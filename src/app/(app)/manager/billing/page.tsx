'use client'

/**
 * Billing — Faturas, Pagamentos, City Ledger e Caixas.
 *
 * Página unificada de cobrança/faturamento que substitui o "manage só
 * via folio". Tabs:
 *   · Faturas (NF) — fiscal_invoices: queue/issued/error/cancelled
 *   · Pagamentos online — payments: pix/card/boleto status
 *   · City Ledger (AR) — contas company/agency com saldo
 *   · Caixas — sessões abertas/fechadas por usuário
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Receipt, CreditCard, Building2, Wallet, Plus, Send,
  AlertCircle, CheckCircle2, Clock, X, Search, Ban,
} from 'lucide-react'
import { translateRpcError } from '@/lib/rpc-errors'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

function formatBRL(n: number): string {
  return Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })
}

type FiscalInvoice = {
  id: string
  folio_id: string
  provider: string
  status: 'queued' | 'issued' | 'error' | 'cancelled'
  invoice_number: string | null
  invoice_url: string | null
  total_amount: number
  error_message: string | null
  issued_at: string | null
  created_at: string
}

type Payment = {
  id: string
  folio_id: string
  provider: string
  method: string
  status: 'pending' | 'paid' | 'failed' | 'refunded' | 'expired'
  amount: number
  pix_qr_code: string | null
  checkout_url: string | null
  paid_at: string | null
  created_at: string
}

type CityLedgerAccount = {
  id: string
  account_kind: 'company' | 'agency' | 'corporate_event' | 'group' | 'other'
  name: string
  legal_name: string | null
  document_number: string | null
  email: string | null
  payment_terms_days: number
  credit_limit: number
  current_balance: number
  status: 'active' | 'suspended' | 'closed'
}

type CashierSession = {
  id: string
  opened_by: string
  opened_at: string
  opening_amount: number
  closed_by: string | null
  closed_at: string | null
  expected_amount: number | null
  counted_amount: number | null
  difference: number | null
  status: 'open' | 'closed'
  totals: Record<string, { amount: number; count: number }>
  item_count: number
}

type Tab = 'invoices' | 'payments' | 'ledger' | 'cashiers'

export default function BillingPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [tab, setTab] = useState<Tab>('invoices')
  const [loading, setLoading] = useState(true)

  const [invoices, setInvoices] = useState<FiscalInvoice[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [accounts, setAccounts] = useState<CityLedgerAccount[]>([])
  const [sessions, setSessions] = useState<CashierSession[]>([])
  const [profilesById, setProfilesById] = useState<Map<string, string>>(new Map())

  const [showNewAccount, setShowNewAccount] = useState(false)
  const [accountForm, setAccountForm] = useState({
    name: '', legal_name: '', document_number: '', email: '',
    account_kind: 'company' as CityLedgerAccount['account_kind'],
    payment_terms_days: '30', credit_limit: '0',
  })

  const load = useCallback(async () => {
    if (authLoading || !currentUser) return
    if (!propertyId) return
    setLoading(true)

    const [invRes, payRes, accRes, sesRes, profRes] = await Promise.all([
      supabase.from('fiscal_invoices').select('*').eq('property_id', propertyId).order('created_at', { ascending: false }).limit(100),
      supabase.from('payments').select('*').eq('property_id', propertyId).order('created_at', { ascending: false }).limit(100),
      supabase.from('city_ledger_accounts').select('*').eq('property_id', propertyId).order('name'),
      supabase.from('cashier_sessions').select('*').eq('property_id', propertyId).order('opened_at', { ascending: false }).limit(50),
      supabase.from('profiles').select('id, full_name').eq('property_id', propertyId),
    ])
    setInvoices((invRes.data ?? []) as FiscalInvoice[])
    setPayments((payRes.data ?? []) as Payment[])
    setAccounts((accRes.data ?? []) as CityLedgerAccount[])
    setSessions((sesRes.data ?? []) as CashierSession[])
    const m = new Map<string, string>()
    ;(profRes.data ?? []).forEach((p: { id: string; full_name: string | null }) => {
      m.set(p.id, p.full_name ?? p.id)
    })
    setProfilesById(m)
    setLoading(false)
  }, [propertyId, authLoading, currentUser])

  useEffect(() => { load() }, [load])

  const counts = useMemo(() => ({
    invoices: invoices.filter(i => i.status === 'queued' || i.status === 'error').length,
    payments: payments.filter(p => p.status === 'pending' || p.status === 'failed').length,
    ledger: accounts.filter(a => a.current_balance > 0).length,
    cashiers: sessions.filter(s => s.status === 'open').length,
  }), [invoices, payments, accounts, sessions])

  const createAccount = async () => {
    if (!propertyId) return
    if (!accountForm.name.trim()) { toast.error('Nome obrigatório'); return }
    const id = `cla-${Date.now()}`
    const { error } = await supabase.from('city_ledger_accounts').insert({
      id,
      property_id: propertyId,
      account_kind: accountForm.account_kind,
      name: accountForm.name.trim(),
      legal_name: accountForm.legal_name.trim() || null,
      document_number: accountForm.document_number.trim() || null,
      email: accountForm.email.trim() || null,
      payment_terms_days: parseInt(accountForm.payment_terms_days) || 30,
      credit_limit: parseFloat(accountForm.credit_limit) || 0,
    })
    if (error) { toast.error(error.message); return }
    toast.success('Conta criada')
    setShowNewAccount(false)
    setAccountForm({
      name: '', legal_name: '', document_number: '', email: '',
      account_kind: 'company', payment_terms_days: '30', credit_limit: '0',
    })
    load()
  }

  if (loading) {
    return (
      <div className="page-enter">
        <Header title="Cobrança & Faturamento" />
        <div className="p-8 text-center text-sm text-ink-500">{t('common.loading')}</div>
      </div>
    )
  }

  return (
    <div className="page-enter">
      <Header title="Cobrança & Faturamento" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 py-6 space-y-6">
        <div>
          <h1 className="font-display text-3xl text-ink-700">Cobrança & Faturamento</h1>
          <p className="text-sm text-ink-500 mt-1">
            Faturas fiscais, pagamentos online, contas a receber e sessões de caixa
          </p>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-bone-100 rounded-xl p-1 overflow-x-auto">
          {([
            { id: 'invoices' as Tab, label: 'Faturas (NF)', icon: <Receipt size={14} strokeWidth={1.5} />, count: counts.invoices },
            { id: 'payments' as Tab, label: 'Pagamentos', icon: <CreditCard size={14} strokeWidth={1.5} />, count: counts.payments },
            { id: 'ledger' as Tab, label: 'City Ledger', icon: <Building2 size={14} strokeWidth={1.5} />, count: counts.ledger },
            { id: 'cashiers' as Tab, label: 'Caixas', icon: <Wallet size={14} strokeWidth={1.5} />, count: counts.cashiers },
          ]).map(it => (
            <button
              key={it.id}
              onClick={() => setTab(it.id)}
              className={cn(
                'flex-shrink-0 flex items-center gap-1.5 py-2 px-3 rounded-lg text-sm font-medium transition-all whitespace-nowrap',
                tab === it.id ? 'bg-white text-ink-600 shadow-luxury' : 'text-ink-400 hover:text-ink-500',
              )}
            >
              {it.icon}
              <span>{it.label}</span>
              {it.count > 0 && (
                <span className="text-[10px] font-mono bg-clay-100 text-clay-700 rounded-full px-1.5">
                  {it.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {tab === 'invoices' && <InvoicesTab invoices={invoices} onRefresh={load} />}
        {tab === 'payments' && <PaymentsTab payments={payments} />}
        {tab === 'ledger' && (
          <LedgerTab
            accounts={accounts}
            onNewAccount={() => setShowNewAccount(true)}
            onRefresh={load}
          />
        )}
        {tab === 'cashiers' && (
          <CashiersTab sessions={sessions} profilesById={profilesById} />
        )}
      </div>

      {showNewAccount && (
        <div className="fixed inset-0 bg-ink-900/55 backdrop-blur-md z-50 flex items-end md:items-center justify-center">
          <div className="bg-bone-50 w-full md:max-w-md md:rounded-2xl rounded-t-2xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-display text-xl text-ink-700">Nova conta AR</h2>
              <button onClick={() => setShowNewAccount(false)} className="text-ink-400 hover:text-ink-600">
                <X size={20} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-ink-500 mb-1 block">Tipo</label>
                <select
                  value={accountForm.account_kind}
                  onChange={(e) => setAccountForm(p => ({ ...p, account_kind: e.target.value as CityLedgerAccount['account_kind'] }))}
                  className="cc-input !py-2 !text-sm w-full"
                >
                  <option value="company">Empresa</option>
                  <option value="agency">Agência</option>
                  <option value="corporate_event">Evento corporativo</option>
                  <option value="group">Grupo</option>
                  <option value="other">Outro</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-ink-500 mb-1 block">Nome</label>
                <input
                  value={accountForm.name}
                  onChange={(e) => setAccountForm(p => ({ ...p, name: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                  autoFocus
                />
              </div>
              <div>
                <label className="text-xs text-ink-500 mb-1 block">Razão social (opc.)</label>
                <input
                  value={accountForm.legal_name}
                  onChange={(e) => setAccountForm(p => ({ ...p, legal_name: e.target.value }))}
                  className="cc-input !py-2 !text-sm w-full"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">CNPJ/CPF</label>
                  <input
                    value={accountForm.document_number}
                    onChange={(e) => setAccountForm(p => ({ ...p, document_number: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </div>
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">Email</label>
                  <input
                    type="email"
                    value={accountForm.email}
                    onChange={(e) => setAccountForm(p => ({ ...p, email: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">Prazo (dias)</label>
                  <input
                    type="number"
                    value={accountForm.payment_terms_days}
                    onChange={(e) => setAccountForm(p => ({ ...p, payment_terms_days: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </div>
                <div>
                  <label className="text-xs text-ink-500 mb-1 block">Limite (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={accountForm.credit_limit}
                    onChange={(e) => setAccountForm(p => ({ ...p, credit_limit: e.target.value }))}
                    className="cc-input !py-2 !text-sm w-full"
                  />
                </div>
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowNewAccount(false)} className="cc-btn-ghost flex-1">Cancelar</button>
              <button onClick={createAccount} className="cc-btn-primary flex-1">Criar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Tab: Faturas (NF) ──────────────────────────────────────────────

function InvoicesTab({ invoices, onRefresh }: { invoices: FiscalInvoice[]; onRefresh: () => void }) {
  const { t } = useTheme()
  const [search, setSearch] = useState('')
  const [cancelTarget, setCancelTarget] = useState<FiscalInvoice | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelling, setCancelling] = useState(false)

  const filtered = invoices.filter(i =>
    !search ||
    i.id.toLowerCase().includes(search.toLowerCase()) ||
    (i.invoice_number ?? '').toLowerCase().includes(search.toLowerCase()) ||
    i.folio_id.toLowerCase().includes(search.toLowerCase())
  )

  const confirmCancel = async () => {
    if (!cancelTarget) return
    if (cancelReason.trim().length < 15) {
      toast.error('Motivo deve ter no mínimo 15 caracteres (exigência da Receita)')
      return
    }
    setCancelling(true)
    const { data, error } = await supabase.rpc('cancel_fiscal_invoice', {
      p_invoice_id: cancelTarget.id,
      p_reason: cancelReason.trim(),
    })
    setCancelling(false)
    if (error) { toast.error(translateRpcError(error, t)); return }
    const result = data as { ok: boolean; error?: string }
    if (!result.ok) { toast.error(result.error ?? 'Erro'); return }
    toast.success('NF cancelada')
    setCancelTarget(null); setCancelReason('')
    onRefresh()
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Search size={14} strokeWidth={1.5} className="text-ink-400" />
        <input
          placeholder="Buscar por nº NF ou folio…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="cc-input !py-2 !text-sm flex-1"
        />
      </div>
      {filtered.length === 0 ? (
        <div className="card-luxury p-6 text-center text-sm text-ink-400">Nenhuma fatura encontrada.</div>
      ) : (
        <div className="card-luxury divide-y divide-cc-border">
          {filtered.map(inv => (
            <div key={inv.id} className="p-3 flex items-center gap-3 text-sm flex-wrap md:flex-nowrap">
              <InvoiceStatusBadge status={inv.status} />
              <div className="flex-1 min-w-0">
                <div className="text-ink-700 font-medium">
                  {inv.invoice_number ?? <span className="text-ink-400 font-normal">— sem nº ainda —</span>}
                </div>
                <div className="text-[11px] text-ink-400 font-mono truncate">
                  {inv.provider} · folio {inv.folio_id}
                </div>
                {inv.error_message && (
                  <div className="text-[11px] text-status-alert mt-0.5 truncate">{inv.error_message}</div>
                )}
              </div>
              <div className="tabular-nums font-medium text-ink-700 flex-shrink-0">
                {formatBRL(inv.total_amount)}
              </div>
              {inv.invoice_url && (
                <a
                  href={inv.invoice_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cc-btn-ghost inline-flex items-center gap-1 text-xs flex-shrink-0"
                >
                  Ver NF
                </a>
              )}
              {(inv.status === 'issued' || inv.status === 'queued') && (
                <button
                  onClick={() => { setCancelTarget(inv); setCancelReason('') }}
                  className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full text-status-alert-text hover:bg-status-alert-soft transition flex-shrink-0"
                  title="Cancelar NF"
                >
                  <Ban size={11} strokeWidth={1.5} />
                  Cancelar
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {cancelTarget && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-ink-900/30 backdrop-blur-md"
          onClick={() => setCancelTarget(null)}
        >
          <div
            className="w-full md:max-w-md md:rounded-[14px] rounded-t-2xl p-6 shadow-xl
                       bg-bone-50/85 backdrop-blur-2xl border border-bone-300/60"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl text-ink-700">Cancelar NF</h2>
              <button onClick={() => setCancelTarget(null)} className="text-ink-400 hover:text-ink-600">
                <X size={20} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-600 mb-3">
              {cancelTarget.invoice_number ?? cancelTarget.id} · {formatBRL(cancelTarget.total_amount)}
            </p>
            <p className="text-xs text-ink-500 mb-4">
              A Receita Federal exige motivo com no mínimo 15 caracteres pra cancelar uma NF emitida. O cancelamento é definitivo.
            </p>
            <label className="text-xs text-ink-600 mb-1 block">Motivo do cancelamento *</label>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
              autoFocus
              placeholder="Ex: Cobrança duplicada, dados do cliente incorretos, valor divergente do contrato…"
              className="w-full px-3 py-2.5 text-sm rounded-[10px] resize-none
                         bg-bone-50/70 border border-bone-300/60 backdrop-blur-sm
                         text-ink-700 placeholder:text-ink-400
                         focus:outline-none focus:border-sage-400 focus:bg-bone-50"
            />
            <p className="text-[10px] text-ink-500 mt-1">
              {cancelReason.length}/15 caracteres mínimos
            </p>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setCancelTarget(null)} className="cc-btn-ghost flex-1" disabled={cancelling}>
                Cancelar
              </button>
              <button
                onClick={confirmCancel}
                disabled={cancelling || cancelReason.trim().length < 15}
                className="cc-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 !bg-status-alert hover:!bg-status-alert/90"
              >
                <Ban size={13} strokeWidth={1.5} />
                {cancelling ? 'Cancelando…' : 'Confirmar cancelamento'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Tab: Pagamentos online ──────────────────────────────────────────

function PaymentsTab({ payments }: { payments: Payment[] }) {
  return (
    <div className="space-y-3">
      {payments.length === 0 ? (
        <div className="card-luxury p-6 text-center text-sm text-ink-400">Nenhum pagamento criado.</div>
      ) : (
        <div className="card-luxury divide-y divide-cc-border">
          {payments.map(p => (
            <div key={p.id} className="p-3 flex items-center gap-3 text-sm flex-wrap md:flex-nowrap">
              <PaymentStatusBadge status={p.status} />
              <div className="flex-1 min-w-0">
                <div className="text-ink-700 font-medium">
                  {p.method.toUpperCase()} · {p.provider}
                </div>
                <div className="text-[11px] text-ink-400 font-mono truncate">
                  folio {p.folio_id}
                  {p.paid_at && ` · pago em ${new Date(p.paid_at).toLocaleDateString('pt-BR')}`}
                </div>
              </div>
              <div className="tabular-nums font-medium text-ink-700 flex-shrink-0">
                {formatBRL(p.amount)}
              </div>
              {p.checkout_url && p.status === 'pending' && (
                <a
                  href={p.checkout_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cc-btn-ghost inline-flex items-center gap-1 text-xs flex-shrink-0"
                >
                  Cobrar
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Tab: City Ledger (AR) ──────────────────────────────────────────

function LedgerTab({
  accounts, onNewAccount, onRefresh,
}: { accounts: CityLedgerAccount[]; onNewAccount: () => void; onRefresh: () => void }) {
  const totalAR = accounts.reduce((s, a) => s + Number(a.current_balance), 0)
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-3">
          <span className="text-[11px] uppercase tracking-wider text-cc-text-muted">Total a receber</span>
          <span className="font-display text-xl text-ink-700 tabular-nums">{formatBRL(totalAR)}</span>
        </div>
        <button onClick={onNewAccount} className="cc-btn-ghost inline-flex items-center gap-1.5 text-xs">
          <Plus size={12} strokeWidth={1.5} />
          Nova conta
        </button>
      </div>
      {accounts.length === 0 ? (
        <div className="card-luxury p-6 text-center text-sm text-ink-400">
          Nenhuma conta cadastrada. Use "Nova conta" pra cadastrar empresas/agências que pagam mensal.
        </div>
      ) : (
        <div className="card-luxury divide-y divide-cc-border">
          {accounts.map(acc => {
            const overLimit = acc.credit_limit > 0 && acc.current_balance > acc.credit_limit
            return (
              <div key={acc.id} className="p-3 flex items-center gap-3 text-sm flex-wrap md:flex-nowrap">
                <div className="flex-1 min-w-0">
                  <div className="text-ink-700 font-medium flex items-center gap-2">
                    {acc.name}
                    <span className="text-[10px] uppercase tracking-wider text-ink-400">{acc.account_kind}</span>
                    {overLimit && (
                      <span className="text-[10px] text-status-alert inline-flex items-center gap-0.5">
                        <AlertCircle size={10} strokeWidth={1.5} /> acima do limite
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-ink-400 font-mono">
                    {acc.document_number ?? '—'} · prazo {acc.payment_terms_days}d
                    {acc.credit_limit > 0 && ` · limite ${formatBRL(acc.credit_limit)}`}
                  </div>
                </div>
                <div className="tabular-nums font-medium text-ink-700 flex-shrink-0">
                  {formatBRL(acc.current_balance)}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ─── Tab: Caixas ─────────────────────────────────────────────────────

function CashiersTab({
  sessions, profilesById,
}: { sessions: CashierSession[]; profilesById: Map<string, string> }) {
  const open = sessions.filter(s => s.status === 'open')
  const closed = sessions.filter(s => s.status === 'closed').slice(0, 30)
  return (
    <div className="space-y-6">
      <section>
        <div className="flex items-center gap-2 mb-3">
          <Wallet size={14} strokeWidth={1.5} className="text-clay-400" />
          <h2 className="text-[11px] uppercase tracking-wider text-cc-text-muted">
            Caixas abertos · {open.length}
          </h2>
        </div>
        {open.length === 0 ? (
          <div className="card-luxury p-6 text-center text-sm text-ink-400">
            Nenhum caixa aberto. Cada usuário abre o próprio caixa em /manager/cash-close.
          </div>
        ) : (
          <div className="card-luxury divide-y divide-cc-border">
            {open.map(s => (
              <div key={s.id} className="p-3 flex items-center gap-3 text-sm">
                <Clock size={14} strokeWidth={1.5} className="text-clay-400" />
                <div className="flex-1 min-w-0">
                  <div className="text-ink-700 font-medium">
                    {profilesById.get(s.opened_by) ?? s.opened_by}
                  </div>
                  <div className="text-[11px] text-ink-400">
                    aberto em {new Date(s.opened_at).toLocaleString('pt-BR')}
                  </div>
                </div>
                <div className="tabular-nums text-ink-700">
                  {formatBRL(Number(s.opening_amount))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="flex items-center gap-2 mb-3">
          <CheckCircle2 size={14} strokeWidth={1.5} className="text-sage-600" />
          <h2 className="text-[11px] uppercase tracking-wider text-cc-text-muted">
            Histórico · {closed.length}
          </h2>
        </div>
        {closed.length === 0 ? (
          <div className="card-luxury p-6 text-center text-sm text-ink-400">
            Nenhuma sessão fechada ainda.
          </div>
        ) : (
          <div className="card-luxury divide-y divide-cc-border">
            {closed.map(s => {
              const diff = Number(s.difference ?? 0)
              return (
                <div key={s.id} className="p-3 flex items-center gap-3 text-sm flex-wrap">
                  <div className="flex-1 min-w-0">
                    <div className="text-ink-700 font-medium">
                      {profilesById.get(s.opened_by) ?? s.opened_by}
                    </div>
                    <div className="text-[11px] text-ink-400">
                      {new Date(s.opened_at).toLocaleString('pt-BR')}
                      {s.closed_at && ` → ${new Date(s.closed_at).toLocaleString('pt-BR')}`}
                      · {s.item_count} transações
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="tabular-nums font-medium text-ink-700">
                      {formatBRL(Number(s.counted_amount ?? 0))}
                    </div>
                    {Math.abs(diff) > 0.01 && (
                      <div className={`text-[11px] tabular-nums ${diff < 0 ? 'text-status-alert' : 'text-sage-600'}`}>
                        {diff > 0 ? '+' : ''}{formatBRL(diff)}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}

function InvoiceStatusBadge({ status }: { status: FiscalInvoice['status'] }) {
  const cfg = {
    queued:    { label: 'Em fila',  bg: 'bg-status-attention-soft', tx: 'text-status-attention-text', icon: <Clock size={11} strokeWidth={1.5} /> },
    issued:    { label: 'Emitida',  bg: 'bg-status-ready-soft',     tx: 'text-status-ready-text',     icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
    error:     { label: 'Erro',     bg: 'bg-status-alert-soft',     tx: 'text-status-alert-text',     icon: <AlertCircle size={11} strokeWidth={1.5} /> },
    cancelled: { label: 'Cancelada',bg: 'bg-bone-100',              tx: 'text-ink-400',               icon: <X size={11} strokeWidth={1.5} /> },
  }[status]
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full ${cfg.bg} ${cfg.tx} flex-shrink-0`}>
      {cfg.icon}
      {cfg.label}
    </span>
  )
}

function PaymentStatusBadge({ status }: { status: Payment['status'] }) {
  const cfg = {
    pending:  { label: 'Pendente', bg: 'bg-status-attention-soft', tx: 'text-status-attention-text', icon: <Clock size={11} strokeWidth={1.5} /> },
    paid:     { label: 'Pago',     bg: 'bg-status-ready-soft',     tx: 'text-status-ready-text',     icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
    failed:   { label: 'Falhou',   bg: 'bg-status-alert-soft',     tx: 'text-status-alert-text',     icon: <AlertCircle size={11} strokeWidth={1.5} /> },
    refunded: { label: 'Estornado',bg: 'bg-bone-100',              tx: 'text-ink-500',               icon: <X size={11} strokeWidth={1.5} /> },
    expired:  { label: 'Expirado', bg: 'bg-bone-100',              tx: 'text-ink-400',               icon: <X size={11} strokeWidth={1.5} /> },
  }[status]
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full ${cfg.bg} ${cfg.tx} flex-shrink-0`}>
      {cfg.icon}
      {cfg.label}
    </span>
  )
}
