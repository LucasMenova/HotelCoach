'use client'

/**
 * Corporate accounts — empresas clientes com pagamento postpaid mensal.
 *
 * Casos de uso (do Felipe):
 *   · IBM Brasil tem contrato anual, paga fatura todo dia 30
 *   · CVC envia hóspedes com tarifa confidencial, paga em 45 dias
 *   · Construtora local tem volume de funcionários, balance até R$ 50k
 *
 * Cada conta tem:
 *   · saldo aberto (current_balance)
 *   · faturas em aberto / pagas / atrasadas
 *   · contrato default opcional
 *   · termos de pagamento (NN dias)
 *
 * Sprint 13 · DOMUS pattern liquid glass
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Building2, Edit2, Trash2, X, Save, FileText, Mail, Phone, AlertCircle, CheckCircle2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { corporateAccountMapper, corporateInvoiceMapper } from '@/lib/db-mappers'
import type { CorporateAccount, CorporateInvoice } from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type AccountWithStats = CorporateAccount & {
  openInvoicesCount: number
  openInvoicesAmount: number
  overdueCount: number
  reservationsYtd: number
  revenueYtd: number
}

type FormState = {
  code: string
  legalName: string
  tradeName: string
  cnpj: string
  contactName: string
  contactEmail: string
  contactPhone: string
  city: string
  state: string
  paymentTermsDays: string
  creditLimit: string
  notes: string
}

const emptyForm: FormState = {
  code: '', legalName: '', tradeName: '', cnpj: '',
  contactName: '', contactEmail: '', contactPhone: '',
  city: '', state: '',
  paymentTermsDays: '30', creditLimit: '',
  notes: '',
}

const STATUS_TONE: Record<CorporateInvoice['status'], 'sage' | 'attention' | 'alert' | 'neutral'> = {
  open: 'attention',
  partial: 'attention',
  paid: 'sage',
  overdue: 'alert',
  cancelled: 'neutral',
}

const STATUS_LABEL: Record<CorporateInvoice['status'], string> = {
  open: 'Em aberto',
  partial: 'Parcial',
  paid: 'Paga',
  overdue: 'Atrasada',
  cancelled: 'Cancelada',
}

export default function CorporatePage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [accounts, setAccounts] = useState<AccountWithStats[]>([])
  const [invoices, setInvoices] = useState<CorporateInvoice[]>([])
  const [showAccountForm, setShowAccountForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null)
  const [showInvoiceForm, setShowInvoiceForm] = useState(false)
  const [invoiceForm, setInvoiceForm] = useState({ periodStart: '', periodEnd: '' })

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const [acctRes, invRes] = await Promise.all([
      supabase.rpc('list_corporate_accounts_with_balance', { p_property_id: propertyId }),
      supabase.from('corporate_invoices').select('*').eq('property_id', propertyId).order('issued_at', { ascending: false }).limit(100),
    ])
    if (acctRes.error) toast.error(acctRes.error.message)
    const stats = (acctRes.data as Array<Record<string, unknown>>) ?? []
    setAccounts(stats.map(s => ({
      id: String(s.id),
      propertyId: propertyId,
      code: String(s.code),
      legalName: String(s.legal_name),
      tradeName: s.trade_name ? String(s.trade_name) : undefined,
      cnpj: s.cnpj ? String(s.cnpj) : undefined,
      contactName: s.contact_name ? String(s.contact_name) : undefined,
      contactEmail: s.contact_email ? String(s.contact_email) : undefined,
      contactPhone: undefined,
      country: 'BR',
      paymentTermsDays: Number(s.payment_terms_days ?? 30),
      creditLimit: s.credit_limit != null ? Number(s.credit_limit) : undefined,
      currentBalance: Number(s.current_balance ?? 0),
      defaultContractId: undefined,
      active: Boolean(s.active),
      createdAt: new Date(),
      updatedAt: new Date(),
      openInvoicesCount: Number(s.open_invoices_count ?? 0),
      openInvoicesAmount: Number(s.open_invoices_amount ?? 0),
      overdueCount: Number(s.overdue_count ?? 0),
      reservationsYtd: Number(s.reservations_ytd ?? 0),
      revenueYtd: Number(s.revenue_ytd ?? 0),
    })))
    setInvoices((invRes.data ?? []).map(corporateInvoiceMapper.fromDb))
    setLoading(false)
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const startCreate = () => {
    setEditingId(null)
    setForm(emptyForm)
    setShowAccountForm(true)
  }

  const startEdit = (a: AccountWithStats) => {
    setEditingId(a.id)
    setForm({
      code: a.code,
      legalName: a.legalName,
      tradeName: a.tradeName ?? '',
      cnpj: a.cnpj ?? '',
      contactName: a.contactName ?? '',
      contactEmail: a.contactEmail ?? '',
      contactPhone: a.contactPhone ?? '',
      city: a.city ?? '',
      state: a.state ?? '',
      paymentTermsDays: String(a.paymentTermsDays),
      creditLimit: a.creditLimit ? String(a.creditLimit) : '',
      notes: a.notes ?? '',
    })
    setShowAccountForm(true)
  }

  const cancel = () => {
    setShowAccountForm(false)
    setEditingId(null)
    setForm(emptyForm)
  }

  const saveAccount = async () => {
    if (!propertyId) return
    if (!form.code.trim() || !form.legalName.trim()) {
      toast.error('Código e razão social são obrigatórios')
      return
    }
    setBusy(true)
    const payload = {
      code: form.code.trim().toUpperCase(),
      legal_name: form.legalName.trim(),
      trade_name: form.tradeName.trim() || null,
      cnpj: form.cnpj.trim() || null,
      contact_name: form.contactName.trim() || null,
      contact_email: form.contactEmail.trim() || null,
      contact_phone: form.contactPhone.trim() || null,
      city: form.city.trim() || null,
      state: form.state.trim() || null,
      payment_terms_days: parseInt(form.paymentTermsDays) || 30,
      credit_limit: form.creditLimit ? parseFloat(form.creditLimit) : null,
      notes: form.notes.trim() || null,
    }
    if (editingId) {
      const { error } = await supabase.from('corporate_accounts').update(payload).eq('id', editingId)
      if (error) { toast.error(error.message); setBusy(false); return }
      toast.success('Conta atualizada')
    } else {
      const id = `corp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
      const { error } = await supabase
        .from('corporate_accounts')
        .insert({ ...payload, id, property_id: propertyId, country: 'BR', current_balance: 0, active: true })
      if (error) { toast.error(error.message); setBusy(false); return }
      toast.success('Conta criada')
    }
    cancel()
    setBusy(false)
    load()
  }

  const remove = async (id: string) => {
    if (!confirm('Desativar conta? Faturas existentes mantidas.')) return
    const { error } = await supabase.from('corporate_accounts').update({ active: false }).eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Conta desativada')
    load()
  }

  const generateInvoice = async () => {
    if (!selectedAccountId || !invoiceForm.periodStart || !invoiceForm.periodEnd) {
      toast.error('Preencha período')
      return
    }
    setBusy(true)
    const { data, error } = await supabase.rpc('generate_corporate_invoice', {
      p_corporate_account_id: selectedAccountId,
      p_period_start: invoiceForm.periodStart,
      p_period_end: invoiceForm.periodEnd,
    })
    if (error) {
      const msg = /no_reservations_in_period/i.test(error.message)
        ? 'Sem reservas confirmadas no período pra essa empresa.'
        : error.message
      toast.error(msg)
      setBusy(false); return
    }
    const r = data as { ok: boolean; invoice_number: string; total_amount: number; reservations_count: number }
    if (r.ok) {
      toast.success(`${r.invoice_number} · R$ ${r.total_amount.toFixed(2)} (${r.reservations_count} reservas)`)
      setShowInvoiceForm(false)
      setSelectedAccountId(null)
      setInvoiceForm({ periodStart: '', periodEnd: '' })
      load()
    }
    setBusy(false)
  }

  const markPaid = async (invoiceId: string) => {
    if (!confirm('Marcar fatura como paga (valor total)?')) return
    const { error } = await supabase.rpc('mark_corporate_invoice_paid', {
      p_invoice_id: invoiceId,
      p_amount: null,
    })
    if (error) { toast.error(error.message); return }
    toast.success('Fatura quitada')
    load()
  }

  const totalOpenAmount = useMemo(
    () => accounts.reduce((sum, a) => sum + a.openInvoicesAmount, 0),
    [accounts],
  )
  const totalOverdue = useMemo(
    () => accounts.reduce((sum, a) => sum + a.overdueCount, 0),
    [accounts],
  )

  return (
    <div className="min-h-screen">
      <Header title={tt('nav.corporate', 'Corporate')} />
      <div className="mx-auto max-w-6xl px-4 sm:px-6 md:px-10 py-6 md:py-8 space-y-5">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker tabular-nums">
              {accounts.length} {accounts.length === 1 ? 'empresa' : 'empresas'}
              {totalOverdue > 0 && (
                <span className="!text-status-alert-text ml-2">
                  · {totalOverdue} fatura{totalOverdue > 1 ? 's' : ''} em atraso
                </span>
              )}
            </p>
            <h1 className="font-display text-[34px] md:text-mh-display-l leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">Contas corporativas</h1>
          </div>
          <button onClick={startCreate} className="cc-btn-primary">
            <Plus size={16} strokeWidth={1.5} />
            Nova empresa
          </button>
        </Reveal>

        {/* KPIs */}
        {accounts.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="card-glass p-4">
              <div className="kicker !text-[10.5px] mb-2">A receber</div>
              <div className="font-display text-[28px] leading-none text-ink-700 tabular-nums tracking-[-0.02em]">
                <CountUp value={totalOpenAmount} format={(n) => `R$ ${n.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} />
              </div>
              <div className="text-[11.5px] text-ink-400 mt-2">soma de faturas em aberto</div>
            </div>
            <div className="card-glass p-4">
              <div className="kicker !text-[10.5px] mb-2">Receita YTD</div>
              <div className="font-display text-[28px] leading-none text-sage-600 tabular-nums tracking-[-0.02em]">
                <CountUp value={accounts.reduce((s, a) => s + a.revenueYtd, 0)} format={(n) => `R$ ${Math.round(n).toLocaleString(getBcpLocaleNow())}`} />
              </div>
              <div className="text-[11.5px] text-ink-400 mt-2">
                {accounts.reduce((s, a) => s + a.reservationsYtd, 0)} reservas no ano
              </div>
            </div>
            <div className={cn(
              'card-glass p-4 overflow-hidden',
              totalOverdue > 0 && 'border-status-alert-border',
            )}>
              {totalOverdue > 0 && <span className="absolute left-0 top-4 bottom-4 w-[3px] rounded-full bg-status-alert" aria-hidden />}
              <div className="kicker !text-[10.5px] mb-2">Em atraso</div>
              <div className={cn(
                'font-display text-[28px] leading-none tabular-nums tracking-[-0.02em]',
                totalOverdue > 0 ? 'text-status-alert-text' : 'text-ink-700',
              )}>
                <CountUp value={totalOverdue} />
              </div>
              <div className="text-[11.5px] text-ink-400 mt-2">
                {totalOverdue === 0 ? 'tudo em dia' : 'fatura(s) atrasada(s)'}
              </div>
            </div>
          </div>
        )}

        {/* Account form */}
        {showAccountForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 space-y-4 animate-slide-up">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="kicker">Conta corporativa</p>
                <h3 className="font-display text-[22px] leading-tight text-ink-700 mt-1">
                  {editingId ? 'Editar empresa' : 'Nova empresa'}
                </h3>
              </div>
              <button onClick={cancel} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="Código" hint="Ex: EMP-IBM, AGN-CVC">
                <input value={form.code} onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })} className="input" placeholder="EMP-IBM" />
              </Field>
              <Field label="Razão social">
                <input value={form.legalName} onChange={e => setForm({ ...form, legalName: e.target.value })} className="input" placeholder="IBM Brasil Ltda" />
              </Field>
              <Field label="Nome fantasia">
                <input value={form.tradeName} onChange={e => setForm({ ...form, tradeName: e.target.value })} className="input" />
              </Field>
              <Field label="CNPJ">
                <input value={form.cnpj} onChange={e => setForm({ ...form, cnpj: e.target.value })} className="input" placeholder="00.000.000/0000-00" />
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Field label="Contato">
                <input value={form.contactName} onChange={e => setForm({ ...form, contactName: e.target.value })} className="input" />
              </Field>
              <Field label="E-mail">
                <input type="email" value={form.contactEmail} onChange={e => setForm({ ...form, contactEmail: e.target.value })} className="input" />
              </Field>
              <Field label="Telefone">
                <input value={form.contactPhone} onChange={e => setForm({ ...form, contactPhone: e.target.value })} className="input" />
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Field label="Termo de pagamento (dias)" hint="30 = NF + 30">
                <input type="number" min="0" value={form.paymentTermsDays} onChange={e => setForm({ ...form, paymentTermsDays: e.target.value })} className="input" />
              </Field>
              <Field label="Limite de crédito (R$)" hint="Opcional — alerta acima disso">
                <input type="number" min="0" step="0.01" value={form.creditLimit} onChange={e => setForm({ ...form, creditLimit: e.target.value })} className="input" placeholder="50000" />
              </Field>
              <Field label="Cidade / UF">
                <div className="flex gap-2">
                  <input value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} className="input flex-1" placeholder="Cidade" />
                  <input value={form.state} onChange={e => setForm({ ...form, state: e.target.value.toUpperCase().slice(0, 2) })} className="input w-16" placeholder="UF" />
                </div>
              </Field>
            </div>

            <Field label="Notas">
              <textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className="input min-h-[60px]" />
            </Field>

            <div className="flex justify-end gap-2 pt-3 border-t border-bone-200">
              <button onClick={cancel} className="cc-btn-ghost">Cancelar</button>
              <button onClick={saveAccount} disabled={busy} className="cc-btn-primary disabled:opacity-50">
                <Save size={14} strokeWidth={1.5} />
                {busy ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </div>
        )}

        {/* Invoice form */}
        {showInvoiceForm && selectedAccountId && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 space-y-4 animate-slide-up">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="kicker">Fatura</p>
                <h3 className="font-display text-[22px] leading-tight text-ink-700 mt-1">
                  {accounts.find(a => a.id === selectedAccountId)?.legalName}
                </h3>
              </div>
              <button onClick={() => { setShowInvoiceForm(false); setSelectedAccountId(null) }} aria-label="Fechar" className="p-1.5 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/[0.08] transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-[13px] text-ink-400">
              Consolida as reservas da empresa no período em uma fatura única.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Início do período">
                <input type="date" value={invoiceForm.periodStart} onChange={e => setInvoiceForm({ ...invoiceForm, periodStart: e.target.value })} className="input" />
              </Field>
              <Field label="Fim do período">
                <input type="date" value={invoiceForm.periodEnd} onChange={e => setInvoiceForm({ ...invoiceForm, periodEnd: e.target.value })} className="input" />
              </Field>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-bone-200">
              <button onClick={() => { setShowInvoiceForm(false); setSelectedAccountId(null) }} className="cc-btn-ghost">
                Cancelar
              </button>
              <button onClick={generateInvoice} disabled={busy} className="cc-btn-primary disabled:opacity-50">
                <FileText size={14} strokeWidth={1.5} />
                {busy ? 'Gerando…' : 'Gerar fatura'}
              </button>
            </div>
          </div>
        )}

        {/* Lista de contas */}
        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <span className="sr-only">Carregando…</span>
            {[0, 1, 2].map(i => <div key={i} className="h-36 rounded-[20px] skeleton-shimmer bg-bone-200" />)}
          </div>
        ) : accounts.length === 0 ? (
          <div className="card-glass">
            <EmptyState
              icon={<Building2 size={22} strokeWidth={1.5} />}
              title="Nenhuma conta corporativa."
              description="Empresas que pagam por fatura mensal entram aqui."
            />
          </div>
        ) : (
          <div className="space-y-3">
            {accounts.map(a => {
              const accountInvoices = invoices.filter(i => i.corporateAccountId === a.id)
              return (
                <div key={a.id} className={cn(
                  'card-glass p-4 sm:p-5 overflow-hidden',
                  a.overdueCount > 0 && 'border-status-alert-border',
                  !a.active && 'opacity-60',
                )}>
                  {a.overdueCount > 0 && <span className="absolute left-0 top-4 bottom-4 w-[3px] rounded-full bg-status-alert" aria-hidden />}
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="flex-1 min-w-[280px]">
                      <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                        <span className="w-8 h-8 rounded-full bg-sage-500/[0.08] text-sage-600 flex items-center justify-center flex-shrink-0">
                          <Building2 size={15} strokeWidth={1.5} />
                        </span>
                        <h3 className="font-display text-[20px] text-ink-700">{a.legalName}</h3>
                        <span className="font-mono text-[10px] uppercase tracking-[0.08em] bg-bone-100 border border-bone-200 text-ink-500 px-2 py-0.5 rounded-full">
                          {a.code}
                        </span>
                        {a.cnpj && (
                          <span className="mono-label !text-[10px]">CNPJ {a.cnpj}</span>
                        )}
                      </div>
                      {(a.contactName || a.contactEmail) && (
                        <div className="flex items-center gap-3 text-xs text-ink-500 mb-2">
                          {a.contactName && <span>{a.contactName}</span>}
                          {a.contactEmail && (
                            <span className="inline-flex items-center gap-1">
                              <Mail size={11} strokeWidth={1.5} />
                              {a.contactEmail}
                            </span>
                          )}
                          {a.contactPhone && (
                            <span className="inline-flex items-center gap-1">
                              <Phone size={11} strokeWidth={1.5} />
                              {a.contactPhone}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs mt-3">
                        <Stat label="A receber"
                          value={`R$ ${a.openInvoicesAmount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}`}
                          tone={a.openInvoicesAmount > 0 ? 'attention' : 'sage'} />
                        <Stat label="Em atraso"
                          value={String(a.overdueCount)}
                          tone={a.overdueCount > 0 ? 'alert' : undefined} />
                        <Stat label="Reservas YTD" value={String(a.reservationsYtd)} />
                        <Stat label="Receita YTD"
                          value={`R$ ${a.revenueYtd.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 0 })}`} />
                      </div>
                      {a.creditLimit && a.openInvoicesAmount > a.creditLimit && (
                        <div className="mt-3 inline-flex items-center gap-1.5 text-[11.5px] text-status-alert-text px-2.5 py-1 rounded-full bg-status-alert-soft border border-status-alert-border">
                          <AlertCircle size={11} strokeWidth={1.5} />
                          Acima do limite de crédito (R$ {a.creditLimit.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 0 })})
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      <button
                        onClick={() => { setSelectedAccountId(a.id); setShowInvoiceForm(true) }}
                        className="cc-btn-secondary !px-3 !py-1.5 !text-xs inline-flex items-center gap-1"
                      >
                        <FileText size={12} strokeWidth={1.5} />
                        Gerar fatura
                      </button>
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => startEdit(a)} aria-label="Editar" title="Editar"
                          className="p-2 rounded-full text-ink-500 hover:bg-sage-500/[0.08] hover:text-ink-700 transition-colors duration-mh-fast">
                          <Edit2 size={14} strokeWidth={1.5} />
                        </button>
                        <button onClick={() => remove(a.id)} aria-label="Remover" title="Remover"
                          className="p-2 rounded-full text-status-alert-text hover:bg-status-alert-soft transition-colors duration-mh-fast">
                          <Trash2 size={14} strokeWidth={1.5} />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Faturas dessa conta */}
                  {accountInvoices.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-bone-200">
                      <div className="kicker !text-[10px] mb-2">
                        Faturas · {accountInvoices.length}
                      </div>
                      <div className="space-y-1.5">
                        {accountInvoices.slice(0, 5).map(inv => (
                          <div key={inv.id} className="flex items-center justify-between text-xs gap-2 py-2 px-2.5 rounded-[10px] hover:bg-sage-500/[0.05] transition-colors duration-mh-fast">
                            <div className="flex items-center gap-2 flex-1 min-w-0">
                              <span className="font-mono text-ink-700">{inv.invoiceNumber}</span>
                              <span className="text-ink-500 font-mono tabular-nums">
                                {inv.periodStart.toLocaleDateString(getBcpLocaleNow())} → {inv.periodEnd.toLocaleDateString(getBcpLocaleNow())}
                              </span>
                              <span className={cn(
                                'text-[10px] font-medium px-2 py-0.5 rounded-full border',
                                STATUS_TONE[inv.status] === 'attention' && 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
                                STATUS_TONE[inv.status] === 'sage' && 'bg-status-ready-soft text-status-ready-text border-status-ready-border',
                                STATUS_TONE[inv.status] === 'alert' && 'bg-status-alert-soft text-status-alert-text border-status-alert-border',
                                STATUS_TONE[inv.status] === 'neutral' && 'bg-bone-100 text-ink-400 border-bone-300',
                              )}>
                                {STATUS_LABEL[inv.status]}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-ink-700 tabular-nums">
                                R$ {inv.totalAmount.toLocaleString(getBcpLocaleNow(), { minimumFractionDigits: 2 })}
                              </span>
                              {inv.status === 'open' || inv.status === 'partial' || inv.status === 'overdue' ? (
                                <button
                                  onClick={() => markPaid(inv.id)}
                                  className="tap-press text-[11px] text-sage-600 inline-flex items-center gap-1 px-2 py-0.5 rounded-full hover:bg-sage-500/[0.1] transition-colors duration-mh-fast"
                                >
                                  <CheckCircle2 size={11} strokeWidth={1.5} />
                                  Quitar
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ))}
                        {accountInvoices.length > 5 && (
                          <div className="mono-label !text-[10px] text-center pt-1">
                            + {accountInvoices.length - 5} faturas mais antigas
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="cc-label">{label}</label>
      {children}
      {hint && <p className="text-[11px] text-ink-400 mt-1">{hint}</p>}
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'sage' | 'attention' | 'alert' }) {
  return (
    <div>
      <div className="kicker !text-[9.5px]">{label}</div>
      <div className={cn(
        'font-mono text-[14px] tabular-nums mt-1',
        tone === 'sage' && 'text-sage-600',
        tone === 'attention' && 'text-status-attention-text',
        tone === 'alert' && 'text-status-alert-text',
        !tone && 'text-ink-700',
      )}>
        {value}
      </div>
    </div>
  )
}
