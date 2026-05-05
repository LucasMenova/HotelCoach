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
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

function formatBRL(n: number): string {
  return Number(n).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })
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
  const { t, tt } = useTheme()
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
      supabase.from('profiles').select('id, name').eq('property_id', propertyId),
    ])
    setInvoices((invRes.data ?? []) as FiscalInvoice[])
    setPayments((payRes.data ?? []) as Payment[])
    setAccounts((accRes.data ?? []) as CityLedgerAccount[])
    setSessions((sesRes.data ?? []) as CashierSession[])
    const m = new Map<string, string>()
    ;(profRes.data ?? []).forEach((p: { id: string; name: string | null }) => {
      m.set(p.id, p.name ?? p.id)
    })
    setProfilesById(m)
    setLoading(false)
  }, [propertyId])

  usePageBootstrap(load, setLoading)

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
        <Header title={tt('nav.billing', 'Cobrança & Faturamento')} />
        <div className="p-8 text-center text-sm text-ink-500">{t('common.loading')}</div>
      </div>
    )
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.billing', 'Cobrança & Faturamento')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 py-6 space-y-5">
        <div>
          <h1 className="font-display text-3xl text-ink-700">Cobrança & Faturamento</h1>
          <p className="text-sm text-ink-500 mt-1">
            NF, pagamentos online, contas a receber e caixas
          </p>
        </div>

        {/* Tabs DOMUS pattern — charcoal pill ativo */}
        <div className="card-glass p-1 inline-flex gap-1 overflow-x-auto">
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
                'flex-shrink-0 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm transition whitespace-nowrap',
                tab === it.id ? 'bg-ink-700 text-bone-50 shadow-sm' : 'text-ink-600 hover:bg-bone-100/60',
              )}
            >
              {it.icon}
              <span>{it.label}</span>
              <span className={cn(
                'text-[10px] font-mono rounded-full px-1.5 tabular-nums',
                tab === it.id ? 'bg-bone-50/20 text-bone-50' : 'bg-bone-200/60 text-ink-500',
              )}>
                {it.count}
              </span>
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
  const stats = {
    queued: invoices.filter(i => i.status === 'queued').length,
    issued: invoices.filter(i => i.status === 'issued').length,
    error: invoices.filter(i => i.status === 'error').length,
    cancelled: invoices.filter(i => i.status === 'cancelled').length,
  }
  const totalIssued = invoices.filter(i => i.status === 'issued').reduce((s, i) => s + Number(i.total_amount), 0)

  return (
    <div className="space-y-4">
      {/* KPIs */}
      {invoices.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiTile label="Em fila" count={stats.queued} value={null} tone="attention" />
          <KpiTile label="Emitidas" count={stats.issued} value={formatBRL(totalIssued)} tone="ready" />
          <KpiTile label="Erro" count={stats.error} value={null} tone={stats.error > 0 ? 'alert' : 'neutral'} />
          <KpiTile label="Canceladas" count={stats.cancelled} value={null} tone="neutral" />
        </div>
      )}

      {invoices.length > 0 && (
        <div className="card-glass p-3 flex items-center gap-3">
          <Search size={14} strokeWidth={1.5} className="text-ink-400 shrink-0" />
          <input
            placeholder="Buscar por nº NF, folio ou ID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input !border-0 !bg-transparent !p-0 focus:!ring-0 focus:!shadow-none"
          />
        </div>
      )}

      {invoices.length === 0 ? (
        <div className="card-glass p-12 text-center">
          <Receipt size={32} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
          <p className="font-display text-lg text-ink-700 mb-1.5">Sem faturas ainda.</p>
          <p className="text-sm text-ink-500">Emita NF a partir do folio quando o hóspede fizer check-out.</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="card-glass p-8 text-center text-sm text-ink-500">
          Nenhuma fatura bate com a busca.
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map(inv => (
            <div key={inv.id} className="card-glass p-4 hover:ring-1 hover:ring-sage-300/50 transition-all">
              <div className="flex items-center gap-4 flex-wrap md:flex-nowrap">
                <InvoiceStatusBadge status={inv.status} />
                <div className="flex-1 min-w-0">
                  <div className="font-display text-base text-ink-700 mb-0.5">
                    {inv.invoice_number ?? <span className="text-ink-400 font-normal italic">sem número</span>}
                  </div>
                  <div className="text-[11px] text-ink-400 inline-flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] uppercase tracking-wide bg-bone-200/50 px-1.5 py-0.5 rounded">
                      {inv.provider}
                    </span>
                    <span className="font-mono">{inv.folio_id.replace(/^f_/, '')}</span>
                  </div>
                  {inv.error_message && (
                    <div className="text-[11px] text-status-alert mt-1 truncate inline-flex items-center gap-1">
                      <AlertCircle size={11} strokeWidth={1.5} />
                      {inv.error_message}
                    </div>
                  )}
                </div>
                <div className="font-display text-xl text-ink-700 tabular-nums shrink-0">
                  {formatBRL(inv.total_amount)}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {inv.invoice_url && (
                    <a
                      href={inv.invoice_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-clay-700 hover:text-clay-800 px-2 py-1 inline-flex items-center gap-1"
                    >
                      Ver NF
                    </a>
                  )}
                  {(inv.status === 'issued' || inv.status === 'queued') && (
                    <button
                      onClick={() => { setCancelTarget(inv); setCancelReason('') }}
                      className="text-xs text-status-alert hover:text-status-alert-text px-2 py-1 inline-flex items-center gap-1"
                      title="Cancelar NF"
                    >
                      <Ban size={11} strokeWidth={1.5} />
                      Cancelar
                    </button>
                  )}
                </div>
              </div>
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
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | Payment['status']>('all')

  const stats = useMemo(() => ({
    pending: payments.filter(p => p.status === 'pending'),
    paid: payments.filter(p => p.status === 'paid'),
    failed: payments.filter(p => p.status === 'failed' || p.status === 'expired'),
    refunded: payments.filter(p => p.status === 'refunded'),
  }), [payments])

  const totalPending = stats.pending.reduce((s, p) => s + Number(p.amount), 0)
  const totalPaid = stats.paid.reduce((s, p) => s + Number(p.amount), 0)

  const filtered = payments.filter(p => {
    if (statusFilter !== 'all' && p.status !== statusFilter) return false
    if (search && !p.folio_id.toLowerCase().includes(search.toLowerCase())
        && !p.method.toLowerCase().includes(search.toLowerCase())
        && !p.provider.toLowerCase().includes(search.toLowerCase())) return false
    return true
  })

  return (
    <div className="space-y-4">
      {/* KPI summary */}
      {payments.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiTile label="Pendente" count={stats.pending.length} value={formatBRL(totalPending)} tone="attention" />
          <KpiTile label="Pago" count={stats.paid.length} value={formatBRL(totalPaid)} tone="ready" />
          <KpiTile label="Falhou / Expirou" count={stats.failed.length} value={null} tone={stats.failed.length > 0 ? 'alert' : 'neutral'} />
          <KpiTile label="Estornado" count={stats.refunded.length} value={null} tone="neutral" />
        </div>
      )}

      {/* Filtros */}
      {payments.length > 0 && (
        <div className="card-glass p-3 flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-1 min-w-[220px]">
            <Search size={14} strokeWidth={1.5} className="text-ink-400 shrink-0" />
            <input
              placeholder="Buscar por folio, método ou provider…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input !border-0 !bg-transparent !p-0 focus:!ring-0 focus:!shadow-none"
            />
          </div>
          <div className="flex gap-1 overflow-x-auto">
            {([
              { v: 'all' as const, label: 'Todos', count: payments.length },
              { v: 'pending' as const, label: 'Pendente', count: stats.pending.length },
              { v: 'paid' as const, label: 'Pago', count: stats.paid.length },
              { v: 'refunded' as const, label: 'Estornado', count: stats.refunded.length },
            ]).map(opt => (
              <button
                key={opt.v}
                onClick={() => setStatusFilter(opt.v)}
                className={cn(
                  'px-3 py-1 rounded-full text-xs whitespace-nowrap transition',
                  statusFilter === opt.v
                    ? 'bg-ink-700 text-bone-50'
                    : 'text-ink-500 hover:bg-bone-100/60',
                )}
              >
                {opt.label} <span className="text-[10px] tabular-nums ml-1 opacity-70">{opt.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Lista */}
      {payments.length === 0 ? (
        <div className="card-glass p-12 text-center">
          <CreditCard size={32} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
          <p className="font-display text-lg text-ink-700 mb-1.5">Sem pagamentos ainda.</p>
          <p className="text-sm text-ink-500">
            Pagamentos online aparecem aqui assim que você cobrar via PIX, cartão ou boleto a partir do folio.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="card-glass p-8 text-center text-sm text-ink-500">
          Nenhum pagamento bate com o filtro.
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map(p => (
            <div key={p.id} className="card-glass p-4 hover:ring-1 hover:ring-sage-300/50 transition-all">
              <div className="flex items-center gap-4 flex-wrap md:flex-nowrap">
                <PaymentStatusBadge status={p.status} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-0.5">
                    <span className="font-display text-base text-ink-700">
                      {methodLabel(p.method)}
                    </span>
                    <span className="text-[10px] uppercase tracking-wide text-ink-400 bg-bone-200/50 px-1.5 py-0.5 rounded">
                      {p.provider}
                    </span>
                  </div>
                  <div className="text-[11px] text-ink-400 inline-flex items-center gap-2 flex-wrap">
                    <span className="font-mono">{p.folio_id.replace(/^f_/, '')}</span>
                    {p.paid_at && (
                      <>
                        <span>·</span>
                        <span>pago em {new Date(p.paid_at).toLocaleDateString(getBcpLocaleNow())}</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-display text-xl text-ink-700 tabular-nums">
                    {formatBRL(p.amount)}
                  </div>
                </div>
                {p.checkout_url && p.status === 'pending' && (
                  <a
                    href={p.checkout_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="cc-btn-primary !px-3 !py-1.5 !text-xs inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Send size={12} strokeWidth={1.5} />
                    Cobrar
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function methodLabel(method: string): string {
  const m: Record<string, string> = {
    pix: 'PIX',
    card: 'Cartão',
    credit_card: 'Crédito',
    debit_card: 'Débito',
    boleto: 'Boleto',
    cash: 'Dinheiro',
    transfer: 'Transferência',
  }
  return m[method.toLowerCase()] ?? method.toUpperCase()
}

function KpiTile({ label, count, value, tone }: { label: string; count: number; value: string | null; tone: 'attention' | 'ready' | 'alert' | 'neutral' }) {
  const toneClass = tone === 'attention' ? 'text-status-attention'
    : tone === 'ready' ? 'text-sage-700'
    : tone === 'alert' ? 'text-status-alert'
    : 'text-ink-700'
  return (
    <div className="card-glass p-3">
      <div className="text-[10px] uppercase tracking-wide text-ink-500 mb-1">{label}</div>
      <div className="flex items-baseline gap-2">
        <div className={cn('font-display text-xl tabular-nums', toneClass)}>
          {count}
        </div>
        {value && (
          <div className="text-[11px] text-ink-500 tabular-nums truncate">{value}</div>
        )}
      </div>
    </div>
  )
}

// ─── Tab: City Ledger (AR) ──────────────────────────────────────────

function LedgerTab({
  accounts, onNewAccount, onRefresh,
}: { accounts: CityLedgerAccount[]; onNewAccount: () => void; onRefresh: () => void }) {
  const totalAR = accounts.reduce((s, a) => s + Number(a.current_balance), 0)
  const overLimitCount = accounts.filter(a => a.credit_limit > 0 && a.current_balance > a.credit_limit).length

  return (
    <div className="space-y-4">
      {accounts.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiTile label="Total a receber" count={accounts.length} value={formatBRL(totalAR)} tone="attention" />
          <KpiTile label="Empresas ativas" count={accounts.filter(a => a.status === 'active').length} value={null} tone="ready" />
          <KpiTile label="Acima do limite" count={overLimitCount} value={null} tone={overLimitCount > 0 ? 'alert' : 'neutral'} />
          <KpiTile label="Suspensas" count={accounts.filter(a => a.status === 'suspended').length} value={null} tone="neutral" />
        </div>
      )}

      <div className="flex items-center justify-end">
        <button onClick={onNewAccount} className="cc-btn-primary !px-3 !py-1.5 !text-xs inline-flex items-center gap-1.5">
          <Plus size={12} strokeWidth={1.5} />
          Nova conta
        </button>
      </div>

      {accounts.length === 0 ? (
        <div className="card-glass p-12 text-center">
          <Building2 size={32} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
          <p className="font-display text-lg text-ink-700 mb-1.5">Nenhuma conta cadastrada.</p>
          <p className="text-sm text-ink-500">
            Cadastre empresas/agências que pagam postpaid mensal — fatura única consolidada.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {accounts.map(acc => {
            const overLimit = acc.credit_limit > 0 && acc.current_balance > acc.credit_limit
            return (
              <div key={acc.id} className={cn(
                'card-glass p-4 hover:ring-1 hover:ring-sage-300/50 transition-all',
                overLimit && 'ring-1 ring-status-alert/30',
              )}>
                <div className="flex items-center gap-4 flex-wrap md:flex-nowrap">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-0.5">
                      <span className="font-display text-base text-ink-700">{acc.name}</span>
                      <span className="text-[10px] uppercase tracking-wide bg-bone-200/50 text-ink-500 px-1.5 py-0.5 rounded">
                        {acc.account_kind}
                      </span>
                      {overLimit && (
                        <span className="text-[10px] text-status-alert bg-status-alert/10 px-1.5 py-0.5 rounded inline-flex items-center gap-1">
                          <AlertCircle size={10} strokeWidth={1.5} />
                          acima do limite
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-ink-500 inline-flex items-center gap-2 flex-wrap">
                      <span className="font-mono">{acc.document_number ?? '—'}</span>
                      <span>·</span>
                      <span>prazo {acc.payment_terms_days}d</span>
                      {acc.credit_limit > 0 && (
                        <>
                          <span>·</span>
                          <span>limite {formatBRL(acc.credit_limit)}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={cn(
                      'font-display text-xl tabular-nums',
                      acc.current_balance > 0 ? 'text-status-attention' : 'text-ink-700',
                    )}>
                      {formatBRL(acc.current_balance)}
                    </div>
                    <div className="text-[10px] text-ink-400">saldo</div>
                  </div>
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
  const totalOpen = open.reduce((s, x) => s + Number(x.opening_amount), 0)
  const totalDiff = closed.reduce((s, x) => s + Math.abs(Number(x.difference ?? 0)), 0)

  return (
    <div className="space-y-5">
      {/* KPIs */}
      {sessions.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <KpiTile label="Caixas abertos" count={open.length} value={formatBRL(totalOpen)} tone={open.length > 0 ? 'attention' : 'neutral'} />
          <KpiTile label="Sessões fechadas" count={closed.length} value={null} tone="ready" />
          <KpiTile label="Soma de diferenças" count={closed.filter(c => Math.abs(Number(c.difference ?? 0)) > 0.01).length} value={formatBRL(totalDiff)} tone={totalDiff > 0 ? 'alert' : 'neutral'} />
        </div>
      )}

      {/* Abertos */}
      <section>
        <div className="flex items-center gap-2 mb-3">
          <Wallet size={14} strokeWidth={1.5} className="text-ink-500" />
          <h2 className="kicker text-ink-500">Caixas abertos · {open.length}</h2>
        </div>
        {open.length === 0 ? (
          <div className="card-glass p-8 text-center text-sm text-ink-500">
            Nenhum caixa aberto agora. Cada usuário abre em <span className="font-mono text-ink-700">/manager/cash-close</span>.
          </div>
        ) : (
          <div className="space-y-2">
            {open.map(s => (
              <div key={s.id} className="card-glass p-4 ring-1 ring-status-attention/20">
                <div className="flex items-center gap-4">
                  <Clock size={16} strokeWidth={1.5} className="text-status-attention shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="font-display text-base text-ink-700">
                      {profilesById.get(s.opened_by) ?? s.opened_by}
                    </div>
                    <div className="text-[11px] text-ink-500">
                      aberto em {new Date(s.opened_at).toLocaleString(getBcpLocaleNow())}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-display text-xl text-ink-700 tabular-nums">
                      {formatBRL(Number(s.opening_amount))}
                    </div>
                    <div className="text-[10px] text-ink-400">abertura</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Histórico fechado */}
      <section>
        <div className="flex items-center gap-2 mb-3">
          <CheckCircle2 size={14} strokeWidth={1.5} className="text-ink-500" />
          <h2 className="kicker text-ink-500">Histórico · {closed.length}</h2>
        </div>
        {closed.length === 0 ? (
          <div className="card-glass p-8 text-center text-sm text-ink-500">
            Nenhuma sessão fechada ainda.
          </div>
        ) : (
          <div className="space-y-2">
            {closed.map(s => {
              const diff = Number(s.difference ?? 0)
              const hasDiff = Math.abs(diff) > 0.01
              return (
                <div key={s.id} className={cn(
                  'card-glass p-4',
                  hasDiff && diff < 0 && 'ring-1 ring-status-alert/20',
                )}>
                  <div className="flex items-center gap-4 flex-wrap md:flex-nowrap">
                    <div className="flex-1 min-w-0">
                      <div className="font-display text-base text-ink-700">
                        {profilesById.get(s.opened_by) ?? s.opened_by}
                      </div>
                      <div className="text-[11px] text-ink-500 inline-flex flex-wrap items-center gap-x-1.5">
                        <span>{new Date(s.opened_at).toLocaleString(getBcpLocaleNow())}</span>
                        {s.closed_at && (
                          <>
                            <span>→</span>
                            <span>{new Date(s.closed_at).toLocaleString(getBcpLocaleNow())}</span>
                          </>
                        )}
                        <span>·</span>
                        <span>{s.item_count} transações</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-display text-xl text-ink-700 tabular-nums">
                        {formatBRL(Number(s.counted_amount ?? 0))}
                      </div>
                      {hasDiff ? (
                        <div className={cn(
                          'text-[11px] tabular-nums',
                          diff < 0 ? 'text-status-alert' : 'text-sage-700',
                        )}>
                          {diff > 0 ? '+' : ''}{formatBRL(diff)}
                        </div>
                      ) : (
                        <div className="text-[10px] text-sage-700">batido ✓</div>
                      )}
                    </div>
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
