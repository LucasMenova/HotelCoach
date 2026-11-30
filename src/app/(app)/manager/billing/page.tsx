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
import { useCallback, useMemo, useState } from 'react'
import {
  Receipt, CreditCard, Building2, Wallet, Plus, Send,
  AlertCircle, CheckCircle2, Clock, X, Search, Ban, Check, Loader2, ExternalLink,
} from 'lucide-react'
import { motion, useReducedMotion } from 'framer-motion'
import { useFx } from '@/components/fx/FxProvider'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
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
        <div className="mx-auto max-w-[1440px] px-6 md:px-10 py-8 space-y-5" aria-busy="true">
          <div className="space-y-3">
            <div className="h-3 w-32 rounded-full skeleton-shimmer" />
            <div className="h-9 w-80 rounded-full skeleton-shimmer" />
          </div>
          <div className="h-11 w-[460px] max-w-full rounded-full skeleton-shimmer" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map(i => <div key={i} className="h-24 rounded-[20px] skeleton-shimmer" />)}
          </div>
          <div className="h-80 rounded-[20px] skeleton-shimmer" />
          <p className="mono-label text-center">{t('common.loading')}</p>
        </div>
      </div>
    )
  }

  const TABS: { id: Tab; label: string; icon: React.ReactNode; count: number }[] = [
    { id: 'invoices', label: 'Faturas (NF)', icon: <Receipt size={14} strokeWidth={1.5} />, count: counts.invoices },
    { id: 'payments', label: 'Pagamentos', icon: <CreditCard size={14} strokeWidth={1.5} />, count: counts.payments },
    { id: 'ledger', label: 'City Ledger', icon: <Building2 size={14} strokeWidth={1.5} />, count: counts.ledger },
    { id: 'cashiers', label: 'Caixas', icon: <Wallet size={14} strokeWidth={1.5} />, count: counts.cashiers },
  ]

  return (
    <div className="page-enter">
      <Header title={tt('nav.billing', 'Cobrança & Faturamento')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 py-8 space-y-6">
        <Reveal className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <p className="kicker">Financeiro · cobrança</p>
            <h1 className="font-display text-[34px] md:text-[44px] leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">
              Cobrança & Faturamento
            </h1>
            <p className="text-sm text-ink-400 mt-2">NF, pagamentos online, contas a receber e caixas.</p>
          </div>
        </Reveal>

        {/* Tabs — pílula de vidro deslizante */}
        <Reveal delay={0.05}>
          <div className="glass-subtle rounded-full p-1 inline-flex gap-1 overflow-x-auto max-w-full" role="tablist">
            {TABS.map(it => {
              const active = tab === it.id
              return (
                <button
                  key={it.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(it.id)}
                  className={cn(
                    'relative flex-shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                    active ? 'text-ink-700' : 'text-ink-400 hover:text-ink-700',
                  )}
                >
                  {active && (
                    <ActivePill layoutId="billing-tab-pill" className="mh-nav-pill" />
                  )}
                  <span className="relative inline-flex items-center gap-1.5">
                    {it.icon}
                    <span>{it.label}</span>
                    {it.count > 0 && (
                      <span className={cn(
                        'text-[10px] font-mono rounded-full px-1.5 py-px tabular-nums',
                        active ? 'bg-clay-500 text-bone-50' : 'bg-bone-200 text-ink-500',
                      )}>
                        {it.count}
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
          </div>
        </Reveal>

        <div key={tab} className="animate-fade-in">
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
      </div>

      {showNewAccount && (
        <div
          className="fixed inset-0 bg-ink-900/55 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
          onClick={() => setShowNewAccount(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-ar-title"
        >
          <div
            className="glass-strong liquid-edge w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-scale-in max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-5">
              <div>
                <p className="kicker">City Ledger</p>
                <h2 id="new-ar-title" className="font-display text-[26px] leading-tight text-ink-700 mt-1">Nova conta AR</h2>
              </div>
              <button onClick={() => setShowNewAccount(false)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="cc-label" htmlFor="ar-kind">Tipo</label>
                <select
                  id="ar-kind"
                  value={accountForm.account_kind}
                  onChange={(e) => setAccountForm(p => ({ ...p, account_kind: e.target.value as CityLedgerAccount['account_kind'] }))}
                  className="input !py-2.5 !text-sm w-full"
                >
                  <option value="company">Empresa</option>
                  <option value="agency">Agência</option>
                  <option value="corporate_event">Evento corporativo</option>
                  <option value="group">Grupo</option>
                  <option value="other">Outro</option>
                </select>
              </div>
              <div>
                <label className="cc-label" htmlFor="ar-name">Nome</label>
                <input
                  id="ar-name"
                  value={accountForm.name}
                  onChange={(e) => setAccountForm(p => ({ ...p, name: e.target.value }))}
                  className="input !py-2.5 !text-sm w-full"
                  autoFocus
                />
              </div>
              <div>
                <label className="cc-label" htmlFor="ar-legal">Razão social · opcional</label>
                <input
                  id="ar-legal"
                  value={accountForm.legal_name}
                  onChange={(e) => setAccountForm(p => ({ ...p, legal_name: e.target.value }))}
                  className="input !py-2.5 !text-sm w-full"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="cc-label" htmlFor="ar-doc">CNPJ/CPF</label>
                  <input
                    id="ar-doc"
                    value={accountForm.document_number}
                    onChange={(e) => setAccountForm(p => ({ ...p, document_number: e.target.value }))}
                    className="input !py-2.5 !text-sm w-full font-mono"
                  />
                </div>
                <div>
                  <label className="cc-label" htmlFor="ar-email">Email</label>
                  <input
                    id="ar-email"
                    type="email"
                    value={accountForm.email}
                    onChange={(e) => setAccountForm(p => ({ ...p, email: e.target.value }))}
                    className="input !py-2.5 !text-sm w-full"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="cc-label" htmlFor="ar-terms">Prazo (dias)</label>
                  <input
                    id="ar-terms"
                    type="number"
                    value={accountForm.payment_terms_days}
                    onChange={(e) => setAccountForm(p => ({ ...p, payment_terms_days: e.target.value }))}
                    className="input !py-2.5 !text-sm w-full font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="cc-label" htmlFor="ar-limit">Limite (R$)</label>
                  <input
                    id="ar-limit"
                    type="number"
                    step="0.01"
                    value={accountForm.credit_limit}
                    onChange={(e) => setAccountForm(p => ({ ...p, credit_limit: e.target.value }))}
                    className="input !py-2.5 !text-sm w-full font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>
            <div className="flex gap-2 mt-6">
              <button onClick={() => setShowNewAccount(false)} className="cc-btn-ghost flex-1">Cancelar</button>
              <button onClick={createAccount} className="cc-btn-primary flex-1">Criar conta</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Primitivas locais ──────────────────────────────────────────────

const TH = 'px-4 py-2.5 text-left font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap'
const TD = 'px-4 py-3 align-middle'

function TableShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="card-luxury overflow-hidden !p-0">
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">{children}</table>
      </div>
    </div>
  )
}

function SearchBar({ value, onChange, placeholder, children }: {
  value: string; onChange: (v: string) => void; placeholder: string; children?: React.ReactNode
}) {
  return (
    <div className="glass-subtle rounded-full px-4 py-2 flex items-center gap-3 flex-wrap">
      <div className="flex items-center gap-2.5 flex-1 min-w-[220px]">
        <Search size={14} strokeWidth={1.5} className="text-ink-400 shrink-0" />
        <input
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full bg-transparent border-0 p-0 text-sm text-ink-700 placeholder:text-ink-300 focus:outline-none focus:ring-0"
        />
        {value && (
          <button onClick={() => onChange('')} className="text-ink-400 hover:text-ink-700 transition-colors" aria-label="Limpar busca">
            <X size={13} strokeWidth={1.5} />
          </button>
        )}
      </div>
      {children}
    </div>
  )
}

function EmptyPanel({ icon, title, description }: { icon?: React.ReactNode; title: string; description?: string }) {
  return (
    <div className="card-luxury">
      <EmptyState icon={icon} title={title} description={description} className="py-12" />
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
          <KpiTile label="Em fila" count={stats.queued} amount={null} tone="attention" />
          <KpiTile label="Emitidas" count={stats.issued} amount={totalIssued} tone="ready" />
          <KpiTile label="Erro" count={stats.error} amount={null} tone={stats.error > 0 ? 'alert' : 'neutral'} />
          <KpiTile label="Canceladas" count={stats.cancelled} amount={null} tone="neutral" />
        </div>
      )}

      {invoices.length > 0 && (
        <SearchBar value={search} onChange={setSearch} placeholder="Buscar por nº NF, folio ou ID…" />
      )}

      {invoices.length === 0 ? (
        <EmptyPanel
          icon={<Receipt size={28} strokeWidth={1.5} />}
          title="Sem faturas ainda."
          description="Emita NF a partir do folio no check-out do hóspede."
        />
      ) : filtered.length === 0 ? (
        <EmptyPanel title="Nenhuma fatura encontrada." description="Ajuste a busca." />
      ) : (
        <TableShell>
          <thead className="border-b border-cc-border">
            <tr>
              <th className={TH}>Status</th>
              <th className={TH}>Nº NF</th>
              <th className={cn(TH, 'hidden md:table-cell')}>Emissor</th>
              <th className={TH}>Folio</th>
              <th className={cn(TH, 'text-right')}>Valor</th>
              <th className={cn(TH, 'text-right')}><span className="sr-only">Ações</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-cc-border">
            {filtered.map(inv => (
              <tr key={inv.id} className={cn(inv.status === 'error' && 'bg-status-alert-soft')}>
                <td className={TD}><InvoiceStatusBadge status={inv.status} /></td>
                <td className={TD}>
                  <div className="font-mono tabular-nums text-ink-700">
                    {inv.invoice_number ?? <span className="text-ink-300 italic font-sans">sem número</span>}
                  </div>
                  {inv.error_message && (
                    <div className="text-[11px] text-status-alert-text mt-1 max-w-[320px] truncate inline-flex items-center gap-1" title={inv.error_message}>
                      <AlertCircle size={11} strokeWidth={1.5} className="shrink-0" />
                      {inv.error_message}
                    </div>
                  )}
                </td>
                <td className={cn(TD, 'hidden md:table-cell')}>
                  <span className="mono-label">{inv.provider}</span>
                </td>
                <td className={cn(TD, 'font-mono text-[12px] text-ink-500 whitespace-nowrap')}>{inv.folio_id.replace(/^f_/, '')}</td>
                <td className={cn(TD, 'text-right font-mono tabular-nums font-medium text-ink-700 whitespace-nowrap')}>
                  {formatBRL(inv.total_amount)}
                </td>
                <td className={cn(TD, 'text-right whitespace-nowrap')}>
                  <div className="inline-flex items-center gap-1">
                    {inv.invoice_url && (
                      <a
                        href={inv.invoice_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cc-btn-ghost !px-2.5 !py-1 !text-xs"
                      >
                        <ExternalLink size={12} strokeWidth={1.5} />
                        Ver NF
                      </a>
                    )}
                    {(inv.status === 'issued' || inv.status === 'queued') && (
                      <button
                        onClick={() => { setCancelTarget(inv); setCancelReason('') }}
                        className="cc-btn-ghost !px-2.5 !py-1 !text-xs text-status-alert-text"
                        title="Cancelar NF"
                      >
                        <Ban size={12} strokeWidth={1.5} />
                        Cancelar
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}

      {cancelTarget && (
        <div
          className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-ink-900/55 p-0 md:p-4"
          onClick={() => setCancelTarget(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-nf-title"
        >
          <div
            className="glass-strong w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-scale-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-4">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-status-alert-text">Ação definitiva</p>
                <h2 id="cancel-nf-title" className="font-display text-[26px] leading-tight text-ink-700 mt-1">Cancelar NF</h2>
              </div>
              <button onClick={() => setCancelTarget(null)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="rounded-[14px] bg-bone-100 px-4 py-3 mb-4 flex items-center justify-between gap-3">
              <span className="font-mono text-[12px] text-ink-500 truncate">{cancelTarget.invoice_number ?? cancelTarget.id}</span>
              <span className="font-mono tabular-nums text-ink-700 font-medium">{formatBRL(cancelTarget.total_amount)}</span>
            </div>
            <p className="text-[13px] text-ink-500 mb-4">
              A Receita exige motivo com no mínimo 15 caracteres. O cancelamento é definitivo.
            </p>
            <label className="cc-label" htmlFor="cancel-nf-reason">Motivo do cancelamento</label>
            <textarea
              id="cancel-nf-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
              autoFocus
              placeholder="Ex.: cobrança duplicada, dados do cliente incorretos…"
              className="input !py-2.5 !text-sm w-full resize-none"
            />
            <div className="mt-2 flex items-center gap-2">
              <div className="h-1 flex-1 rounded-full bg-bone-200 overflow-hidden">
                <div
                  className={cn('h-full rounded-full transition-[width,background-color] duration-mh-base ease-mh',
                    cancelReason.trim().length >= 15 ? 'bg-sage-500' : 'bg-clay-400')}
                  style={{ width: `${Math.min(100, (cancelReason.trim().length / 15) * 100)}%` }}
                />
              </div>
              <span className="font-mono text-[10px] tabular-nums text-ink-400">{Math.min(cancelReason.trim().length, 15)}/15</span>
            </div>
            <div className="flex gap-2 mt-6">
              <button onClick={() => setCancelTarget(null)} className="cc-btn-ghost flex-1" disabled={cancelling}>
                Voltar
              </button>
              <button
                onClick={confirmCancel}
                disabled={cancelling || cancelReason.trim().length < 15}
                className="cc-btn-attention flex-1"
              >
                {cancelling ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Ban size={13} strokeWidth={1.5} />}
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
          <KpiTile label="Pendente" count={stats.pending.length} amount={totalPending} tone="attention" />
          <KpiTile label="Pago" count={stats.paid.length} amount={totalPaid} tone="ready" />
          <KpiTile label="Falhou / Expirou" count={stats.failed.length} amount={null} tone={stats.failed.length > 0 ? 'alert' : 'neutral'} />
          <KpiTile label="Estornado" count={stats.refunded.length} amount={null} tone="neutral" />
        </div>
      )}

      {/* Filtros */}
      {payments.length > 0 && (
        <SearchBar value={search} onChange={setSearch} placeholder="Buscar por folio, método ou emissor…">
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
                  'px-3 py-1 rounded-full text-xs whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                  statusFilter === opt.v
                    ? 'mh-nav-pill text-ink-700'
                    : 'text-ink-400 hover:text-ink-700',
                )}
              >
                {opt.label} <span className="font-mono text-[10px] tabular-nums ml-1 opacity-70">{opt.count}</span>
              </button>
            ))}
          </div>
        </SearchBar>
      )}

      {/* Lista */}
      {payments.length === 0 ? (
        <EmptyPanel
          icon={<CreditCard size={28} strokeWidth={1.5} />}
          title="Sem pagamentos ainda."
          description="Cobranças via PIX, cartão ou boleto emitidas no folio aparecem aqui."
        />
      ) : filtered.length === 0 ? (
        <EmptyPanel title="Nenhum pagamento encontrado." description="Ajuste a busca ou o filtro." />
      ) : (
        <TableShell>
          <thead className="border-b border-cc-border">
            <tr>
              <th className={TH}>Status</th>
              <th className={TH}>Método</th>
              <th className={cn(TH, 'hidden md:table-cell')}>Emissor</th>
              <th className={TH}>Folio</th>
              <th className={cn(TH, 'hidden sm:table-cell')}>Pago em</th>
              <th className={cn(TH, 'text-right')}>Valor</th>
              <th className={cn(TH, 'text-right')}><span className="sr-only">Ações</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-cc-border">
            {filtered.map(p => (
              <tr key={p.id} className={cn((p.status === 'failed') && 'bg-status-alert-soft')}>
                <td className={TD}><PaymentStatusBadge status={p.status} /></td>
                <td className={cn(TD, 'text-ink-700')}>{methodLabel(p.method)}</td>
                <td className={cn(TD, 'hidden md:table-cell')}><span className="mono-label">{p.provider}</span></td>
                <td className={cn(TD, 'font-mono text-[12px] text-ink-500 whitespace-nowrap')}>{p.folio_id.replace(/^f_/, '')}</td>
                <td className={cn(TD, 'hidden sm:table-cell font-mono text-[12px] text-ink-400 tabular-nums whitespace-nowrap')}>
                  {p.paid_at ? new Date(p.paid_at).toLocaleDateString(getBcpLocaleNow()) : '—'}
                </td>
                <td className={cn(TD, 'text-right font-mono tabular-nums font-medium text-ink-700 whitespace-nowrap')}>
                  {formatBRL(p.amount)}
                </td>
                <td className={cn(TD, 'text-right')}>
                  {p.checkout_url && p.status === 'pending' && (
                    <a
                      href={p.checkout_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cc-btn-secondary !px-3 !py-1 !text-xs"
                    >
                      <Send size={12} strokeWidth={1.5} />
                      Cobrar
                    </a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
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

function KpiTile({ label, count, amount, tone }: { label: string; count: number; amount: number | null; tone: 'attention' | 'ready' | 'alert' | 'neutral' }) {
  const toneClass = tone === 'attention' ? 'text-status-attention-text'
    : tone === 'ready' ? 'text-status-ready-text'
    : tone === 'alert' ? 'text-status-alert-text'
    : 'text-ink-700'
  const dot = tone === 'attention' ? 'status-dot-yellow'
    : tone === 'ready' ? 'status-dot-green'
    : tone === 'alert' ? 'status-dot-red'
    : 'bg-bone-300'
  return (
    <div className={cn('card-luxury p-4', tone === 'alert' && count > 0 && '!border-status-alert-border')}>
      <div className="flex items-center gap-2">
        <span className={cn('h-1.5 w-1.5 rounded-full', dot)} />
        <span className="kicker !text-[10px]">{label}</span>
      </div>
      <div className="flex items-baseline gap-2 mt-2 flex-wrap">
        <CountUp value={count} className={cn('font-display text-[28px] leading-none tabular-nums', toneClass)} />
        {amount != null && (
          <CountUp value={amount} format={formatBRL} className="font-mono text-[12px] text-ink-500 tabular-nums truncate" />
        )}
      </div>
    </div>
  )
}

// ─── Tab: City Ledger (AR) ──────────────────────────────────────────

function LedgerTab({
  accounts, onNewAccount,
}: { accounts: CityLedgerAccount[]; onNewAccount: () => void; onRefresh: () => void }) {
  const totalAR = accounts.reduce((s, a) => s + Number(a.current_balance), 0)
  const overLimitCount = accounts.filter(a => a.credit_limit > 0 && a.current_balance > a.credit_limit).length

  return (
    <div className="space-y-4">
      {accounts.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiTile label="Total a receber" count={accounts.length} amount={totalAR} tone="attention" />
          <KpiTile label="Empresas ativas" count={accounts.filter(a => a.status === 'active').length} amount={null} tone="ready" />
          <KpiTile label="Acima do limite" count={overLimitCount} amount={null} tone={overLimitCount > 0 ? 'alert' : 'neutral'} />
          <KpiTile label="Suspensas" count={accounts.filter(a => a.status === 'suspended').length} amount={null} tone="neutral" />
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <p className="kicker">Contas · {accounts.length}</p>
        <button onClick={onNewAccount} className="cc-btn-primary !px-4 !py-2 !text-xs">
          <Plus size={13} strokeWidth={1.5} />
          Nova conta
        </button>
      </div>

      {accounts.length === 0 ? (
        <EmptyPanel
          icon={<Building2 size={28} strokeWidth={1.5} />}
          title="Nenhuma conta cadastrada."
          description="Cadastre empresas e agências com faturamento mensal consolidado."
        />
      ) : (
        <TableShell>
          <thead className="border-b border-cc-border">
            <tr>
              <th className={TH}>Conta</th>
              <th className={cn(TH, 'hidden md:table-cell')}>Documento</th>
              <th className={cn(TH, 'hidden sm:table-cell text-right')}>Prazo</th>
              <th className={cn(TH, 'hidden lg:table-cell text-right')}>Limite</th>
              <th className={cn(TH, 'text-right')}>Saldo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-cc-border">
            {accounts.map(acc => {
              const overLimit = acc.credit_limit > 0 && acc.current_balance > acc.credit_limit
              const usage = acc.credit_limit > 0 ? Math.min(1, Number(acc.current_balance) / Number(acc.credit_limit)) : 0
              return (
                <tr key={acc.id} className={cn(overLimit && 'bg-status-alert-soft')}>
                  <td className={TD}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-ink-700 font-medium">{acc.name}</span>
                      <span className="mono-label">{acc.account_kind}</span>
                      {acc.status !== 'active' && (
                        <span className="rounded-full bg-bone-200 px-2 py-0.5 font-mono text-[10px] text-ink-500">{acc.status}</span>
                      )}
                      {overLimit && (
                        <span className="rounded-full border border-status-alert-border bg-status-alert-soft px-2 py-0.5 text-[10px] text-status-alert-text inline-flex items-center gap-1">
                          <AlertCircle size={10} strokeWidth={1.5} />
                          acima do limite
                        </span>
                      )}
                    </div>
                    {acc.credit_limit > 0 && (
                      <div className="mt-1.5 h-1 w-full max-w-[220px] rounded-full bg-bone-200 overflow-hidden">
                        <div
                          className={cn('h-full rounded-full', overLimit ? 'bg-alert-soft' : usage > 0.8 ? 'bg-clay-400' : 'bg-sage-400')}
                          style={{ width: `${usage * 100}%` }}
                        />
                      </div>
                    )}
                  </td>
                  <td className={cn(TD, 'hidden md:table-cell font-mono text-[12px] text-ink-500 whitespace-nowrap')}>{acc.document_number ?? '—'}</td>
                  <td className={cn(TD, 'hidden sm:table-cell text-right font-mono text-[12px] text-ink-500 tabular-nums')}>{acc.payment_terms_days}d</td>
                  <td className={cn(TD, 'hidden lg:table-cell text-right font-mono text-[12px] text-ink-500 tabular-nums whitespace-nowrap')}>
                    {acc.credit_limit > 0 ? formatBRL(acc.credit_limit) : '—'}
                  </td>
                  <td className={cn(
                    TD, 'text-right font-mono tabular-nums font-medium whitespace-nowrap',
                    overLimit ? 'text-status-alert-text' : acc.current_balance > 0 ? 'text-status-attention-text' : 'text-ink-700',
                  )}>
                    {formatBRL(acc.current_balance)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </TableShell>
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
    <div className="space-y-6">
      {/* KPIs */}
      {sessions.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <KpiTile label="Caixas abertos" count={open.length} amount={totalOpen} tone={open.length > 0 ? 'attention' : 'neutral'} />
          <KpiTile label="Sessões fechadas" count={closed.length} amount={null} tone="ready" />
          <KpiTile label="Soma de diferenças" count={closed.filter(c => Math.abs(Number(c.difference ?? 0)) > 0.01).length} amount={totalDiff} tone={totalDiff > 0 ? 'alert' : 'neutral'} />
        </div>
      )}

      {/* Abertos */}
      <section>
        <div className="flex items-center gap-2 mb-3">
          <Wallet size={14} strokeWidth={1.5} className="text-ink-400" />
          <h2 className="kicker">Caixas abertos · {open.length}</h2>
        </div>
        {open.length === 0 ? (
          <div className="card-luxury px-5 py-6 text-center">
            <p className="font-display text-xl text-ink-700">Nenhum caixa aberto agora.</p>
            <p className="mono-label mt-2">cada operador abre em /manager/cash-close</p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {open.map(s => (
              <div key={s.id} className="card-luxury p-4 flex items-center gap-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-status-attention-border bg-status-attention-soft text-status-attention-text">
                  <Clock size={16} strokeWidth={1.5} />
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-ink-700 font-medium truncate">
                    {profilesById.get(s.opened_by) ?? s.opened_by}
                  </div>
                  <div className="font-mono text-[11px] text-ink-400 tabular-nums">
                    aberto em {new Date(s.opened_at).toLocaleString(getBcpLocaleNow())}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono tabular-nums font-medium text-ink-700">
                    {formatBRL(Number(s.opening_amount))}
                  </div>
                  <div className="mono-label">abertura</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Histórico fechado */}
      <section>
        <div className="flex items-center gap-2 mb-3">
          <CheckCircle2 size={14} strokeWidth={1.5} className="text-ink-400" />
          <h2 className="kicker">Histórico · {closed.length}</h2>
        </div>
        {closed.length === 0 ? (
          <EmptyPanel title="Nenhuma sessão fechada ainda." />
        ) : (
          <TableShell>
            <thead className="border-b border-cc-border">
              <tr>
                <th className={TH}>Operador</th>
                <th className={cn(TH, 'hidden md:table-cell')}>Período</th>
                <th className={cn(TH, 'hidden sm:table-cell text-right')}>Transações</th>
                <th className={cn(TH, 'text-right')}>Contado</th>
                <th className={cn(TH, 'text-right')}>Diferença</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cc-border">
              {closed.map(s => {
                const diff = Number(s.difference ?? 0)
                const hasDiff = Math.abs(diff) > 0.01
                return (
                  <tr key={s.id} className={cn(hasDiff && diff < 0 && 'bg-status-alert-soft')}>
                    <td className={cn(TD, 'text-ink-700 font-medium')}>{profilesById.get(s.opened_by) ?? s.opened_by}</td>
                    <td className={cn(TD, 'hidden md:table-cell font-mono text-[11px] text-ink-400 tabular-nums')}>
                      {new Date(s.opened_at).toLocaleString(getBcpLocaleNow())}
                      {s.closed_at && <> → {new Date(s.closed_at).toLocaleString(getBcpLocaleNow())}</>}
                    </td>
                    <td className={cn(TD, 'hidden sm:table-cell text-right font-mono text-[12px] text-ink-500 tabular-nums')}>{s.item_count}</td>
                    <td className={cn(TD, 'text-right font-mono tabular-nums font-medium text-ink-700 whitespace-nowrap')}>
                      {formatBRL(Number(s.counted_amount ?? 0))}
                    </td>
                    <td className={cn(TD, 'text-right whitespace-nowrap')}>
                      {hasDiff ? (
                        <span className={cn(
                          'inline-flex rounded-full border px-2 py-0.5 font-mono text-[11px] tabular-nums',
                          diff < 0
                            ? 'border-status-alert-border bg-status-alert-soft text-status-alert-text'
                            : 'border-status-ready-border bg-status-ready-soft text-status-ready-text',
                        )}>
                          {diff > 0 ? '+' : ''}{formatBRL(diff)}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-status-ready-text">
                          <Check size={12} strokeWidth={1.5} />
                          batido
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </TableShell>
        )}
      </section>
    </div>
  )
}

function InvoiceStatusBadge({ status }: { status: FiscalInvoice['status'] }) {
  const cfg = {
    queued:    { label: 'Em fila',  cls: 'bg-status-attention-soft text-status-attention-text border-status-attention-border', icon: <Clock size={11} strokeWidth={1.5} /> },
    issued:    { label: 'Emitida',  cls: 'bg-status-ready-soft text-status-ready-text border-status-ready-border',             icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
    error:     { label: 'Erro',     cls: 'bg-status-alert-soft text-status-alert-text border-status-alert-border',             icon: <AlertCircle size={11} strokeWidth={1.5} /> },
    cancelled: { label: 'Cancelada',cls: 'bg-bone-100 text-ink-400 border-cc-border',                                         icon: <X size={11} strokeWidth={1.5} /> },
  }[status]
  return (
    <span className={`inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-full border whitespace-nowrap ${cfg.cls} flex-shrink-0`}>
      {cfg.icon}
      {cfg.label}
    </span>
  )
}

function PaymentStatusBadge({ status }: { status: Payment['status'] }) {
  const cfg = {
    pending:  { label: 'Pendente', cls: 'bg-status-attention-soft text-status-attention-text border-status-attention-border', icon: <Clock size={11} strokeWidth={1.5} /> },
    paid:     { label: 'Pago',     cls: 'bg-status-ready-soft text-status-ready-text border-status-ready-border',             icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
    failed:   { label: 'Falhou',   cls: 'bg-status-alert-soft text-status-alert-text border-status-alert-border',             icon: <AlertCircle size={11} strokeWidth={1.5} /> },
    refunded: { label: 'Estornado',cls: 'bg-bone-100 text-ink-500 border-cc-border',                                         icon: <X size={11} strokeWidth={1.5} /> },
    expired:  { label: 'Expirado', cls: 'bg-bone-100 text-ink-400 border-cc-border',                                         icon: <X size={11} strokeWidth={1.5} /> },
  }[status]
  return (
    <span className={`inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-full border whitespace-nowrap ${cfg.cls} flex-shrink-0`}>
      {cfg.icon}
      {cfg.label}
    </span>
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
