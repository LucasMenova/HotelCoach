'use client'

/**
 * /manager/city-ledger · contas a faturar (city ledger).
 *
 * Empresas e agências com faturamento a prazo. Tudo persiste via RPC:
 *   · city_ledger_overview — contas, aging e folios com saldo
 *   · city_ledger_account_detail — extrato da conta
 *   · city_ledger_post_charge — cobrança, pagamento (baixa FIFO) ou ajuste
 *   · city_ledger_transfer_folio — fatura o saldo do folio para a conta
 *   · city_ledger_account_save — cria/edita conta
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Building2, Plus, ArrowRightLeft, Receipt, Loader2, AlertCircle, Banknote, FileText } from 'lucide-react'
import toast from 'react-hot-toast'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Account = {
  id: string
  name: string
  legal_name: string | null
  account_kind: 'company' | 'agency' | 'corporate_event' | 'group' | 'other'
  document_number: string | null
  email: string | null
  phone: string | null
  payment_terms_days: number
  credit_limit: number
  current_balance: number
  status: 'active' | 'suspended' | 'closed'
  notes: string | null
  overdue: number
  next_due: string | null
  last_activity: string | null
}

type Transferable = {
  folio_id: string
  balance: number
  reservation_id: string
  confirmation_code: string
  status: string
  check_in_date: string
  check_out_date: string
  guest_name: string | null
}

type Overview = {
  can_manage: boolean
  accounts: Account[]
  aging: { current: number; d1_30: number; d31_60: number; d60_plus: number }
  transferable: Transferable[]
}

type LedgerItem = {
  id: string
  source_kind: 'folio_transfer' | 'manual_charge' | 'payment' | 'adjustment'
  description: string
  amount: number
  due_date: string | null
  paid_at: string | null
  posted_at: string
  paid_amount: number
  confirmation_code: string | null
  reservation_id: string | null
  posted_by_name: string | null
}

const KIND_LABEL: Record<Account['account_kind'], string> = {
  company: 'Empresa', agency: 'Agência', corporate_event: 'Evento', group: 'Grupo', other: 'Outro',
}

const ERRORS: Record<string, string> = {
  credit_limit_exceeded: 'Limite de crédito da conta excedido.',
  account_not_active: 'Conta suspensa ou encerrada.',
  no_balance_to_transfer: 'Folio sem saldo a faturar.',
  invalid_amount: 'Informe um valor.',
  description_required: 'Informe a descrição.',
  name_required: 'Informe o nome da conta.',
}

function brl(n: number): string {
  return Number(n || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })
}
function day(ymd: string | null): string {
  if (!ymd) return '—'
  return new Date(ymd.slice(0, 10) + 'T12:00:00').toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit', year: '2-digit' })
}

export default function CityLedgerPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Overview | null>(null)
  const [openAccount, setOpenAccount] = useState<Account | null>(null)
  const [editAccount, setEditAccount] = useState<Partial<Account> | null>(null)
  const [transferTarget, setTransferTarget] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('city_ledger_overview', { p_property_id: propertyId })
      if (!error && r) setData(r as Overview)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const totals = useMemo(() => {
    const accounts = data?.accounts ?? []
    return {
      receivable: accounts.reduce((s, a) => s + Math.max(0, Number(a.current_balance)), 0),
      overdue: accounts.reduce((s, a) => s + Number(a.overdue), 0),
      withBalance: accounts.filter(a => Number(a.current_balance) > 0).length,
    }
  }, [data])

  const activeAccounts = (data?.accounts ?? []).filter(a => a.status === 'active')

  async function transfer(f: Transferable) {
    const accountId = transferTarget[f.folio_id]
    const account = activeAccounts.find(a => a.id === accountId)
    if (!account) { toast.error(tt('cl.pickAccount', 'Escolha a conta a faturar.')); return }
    const ok = await confirm({
      title: tt('cl.transferTitle', `Faturar ${brl(f.balance)} para ${account.name}?`),
      description: tt('cl.transferDesc', `O folio ${f.confirmation_code} recebe um pagamento "Faturado para ${account.name}" e o valor entra no extrato da conta com vencimento em ${account.payment_terms_days} dias.`),
      confirmLabel: tt('cl.transferAction', 'Faturar'),
    })
    if (!ok) return
    setBusy(f.folio_id)
    try {
      const { data: r, error } = await supabase.rpc('city_ledger_transfer_folio', { p_folio_id: f.folio_id, p_account_id: account.id, p_due_date: null })
      const res = r as { ok: boolean; error?: string } | null
      if (error || !res?.ok) { toast.error(ERRORS[res?.error ?? ''] ?? tt('cl.saveError', 'Não foi possível faturar. Tente de novo em um momento.')); return }
      toast.success(tt('cl.transferred', 'Folio faturado'))
      await load()
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.cityLedger', 'Contas a faturar')} />
      <div className="mx-auto max-w-[1200px] px-6 md:px-10 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker mb-2">{tt('cl.kicker', 'Financeiro · City ledger')}</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
              {tt('nav.cityLedger', 'Contas a faturar')}
            </h1>
            <p className="mono-label mt-2.5">
              {totals.withBalance} {tt('cl.withBalance', 'contas com saldo')} · <Link href="/manager/corporate" className="underline">{tt('cl.corporate', 'contratos corporativos')}</Link>
            </p>
          </div>
          {data?.can_manage && (
            <button type="button" onClick={() => setEditAccount({ account_kind: 'company', payment_terms_days: 30, credit_limit: 0 })} className="cc-btn-primary">
              <Plus size={15} strokeWidth={1.5} />
              {tt('cl.newAccount', 'Nova conta')}
            </button>
          )}
        </Reveal>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Kpi label={tt('cl.receivable', 'A receber')} value={totals.receivable} />
          <Kpi label={tt('cl.overdue', 'Vencido')} value={totals.overdue} tone={totals.overdue > 0 ? 'alert' : undefined} />
          <Kpi label={tt('cl.aging30', 'Vencido até 30 dias')} value={data?.aging.d1_30 ?? 0} />
          <Kpi label={tt('cl.aging60', 'Vencido há mais de 30 dias')} value={(data?.aging.d31_60 ?? 0) + (data?.aging.d60_plus ?? 0)}
            tone={(data?.aging.d31_60 ?? 0) + (data?.aging.d60_plus ?? 0) > 0 ? 'alert' : undefined} />
        </div>

        <section className="card-luxury overflow-hidden">
          <div className="px-5 py-4 border-b border-cc-border flex items-baseline justify-between">
            <h2 className="font-display text-xl text-ink-700">{tt('cl.accounts', 'Contas')}</h2>
            <span className="mono-label">{data?.accounts.length ?? 0}</span>
          </div>
          {loading && !data ? (
            <div className="p-5 space-y-2" aria-busy="true">{[0, 1, 2].map(i => <div key={i} className="h-12 rounded-[14px] skeleton-shimmer" />)}</div>
          ) : (data?.accounts.length ?? 0) === 0 ? (
            <EmptyState icon={<Building2 size={26} strokeWidth={1.5} />} title={tt('cl.empty', 'Nenhuma conta a faturar.')}
              meta={tt('cl.emptyMeta', 'empresas e agências com pagamento a prazo')} className="py-10" />
          ) : (
            <ul className="divide-y divide-cc-border">
              {data!.accounts.map(a => (
                <li key={a.id}>
                  <button type="button" onClick={() => setOpenAccount(a)}
                    className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left transition-colors duration-mh-fast ease-mh hover:bg-sage-500/5">
                    <span className="min-w-0">
                      <span className="block text-sm text-ink-700 font-medium truncate">{a.name}</span>
                      <span className="block mono-label truncate">
                        {KIND_LABEL[a.account_kind]} · {a.payment_terms_days} {tt('cl.days', 'dias')}
                        {a.document_number ? ` · ${a.document_number}` : ''}
                        {a.status !== 'active' ? ` · ${a.status === 'suspended' ? tt('cl.suspended', 'suspensa') : tt('cl.closedAcc', 'encerrada')}` : ''}
                      </span>
                    </span>
                    <span className="text-right shrink-0">
                      <span className="block font-mono tabular-nums text-sm text-ink-700">{brl(a.current_balance)}</span>
                      <span className={cn('block mono-label', Number(a.overdue) > 0 && '!text-status-alert-text')}>
                        {Number(a.overdue) > 0 ? `${brl(a.overdue)} ${tt('cl.overdueLower', 'vencido')}` : a.next_due ? `${tt('cl.nextDue', 'vence')} ${day(a.next_due)}` : tt('cl.upToDate', 'em dia')}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card-luxury overflow-hidden">
          <div className="px-5 py-4 border-b border-cc-border flex items-baseline justify-between">
            <h2 className="font-display text-xl text-ink-700">{tt('cl.toBill', 'Folios com saldo')}</h2>
            <span className="mono-label">{data?.transferable.length ?? 0}</span>
          </div>
          {(data?.transferable.length ?? 0) === 0 ? (
            <EmptyState title={tt('cl.noFolios', 'Nenhum folio com saldo.')} meta={tt('cl.noFoliosMeta', 'hospedados e saídas recentes conferidos')} className="py-8" />
          ) : (
            <ul className="divide-y divide-cc-border">
              {data!.transferable.map(f => (
                <li key={f.folio_id} className="px-5 py-3 flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <Link href={`/manager/reservations/${f.reservation_id}`} className="text-sm text-ink-700 font-medium hover:underline">
                      {f.guest_name ?? tt('cl.guest', 'Hóspede')} · {f.confirmation_code}
                    </Link>
                    <p className="mono-label">{day(f.check_in_date)} → {day(f.check_out_date)} · {f.status === 'checked_out' ? tt('cl.checkedOut', 'saiu') : tt('cl.inHouse', 'em casa')}</p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono tabular-nums text-sm text-ink-700">{brl(f.balance)}</span>
                    {data?.can_manage && (
                      <>
                        <select
                          aria-label={tt('cl.account', 'Conta')}
                          value={transferTarget[f.folio_id] ?? ''}
                          onChange={e => setTransferTarget(t => ({ ...t, [f.folio_id]: e.target.value }))}
                          className="input !w-auto !py-1.5 !text-xs !rounded-full"
                        >
                          <option value="">{tt('cl.chooseAccount', 'Conta…')}</option>
                          {activeAccounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                        <button type="button" onClick={() => transfer(f)} disabled={busy === f.folio_id || !transferTarget[f.folio_id]}
                          className="cc-btn-secondary !py-1.5 !text-xs">
                          {busy === f.folio_id ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <ArrowRightLeft size={13} strokeWidth={1.5} />}
                          {tt('cl.transferAction', 'Faturar')}
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {openAccount && (
        <AccountModal
          account={openAccount}
          canManage={!!data?.can_manage}
          onClose={() => setOpenAccount(null)}
          onEdit={() => { setEditAccount(openAccount); setOpenAccount(null) }}
          onChanged={load}
        />
      )}
      {editAccount && propertyId && (
        <AccountForm propertyId={propertyId} initial={editAccount} onClose={() => setEditAccount(null)}
          onSaved={async () => { setEditAccount(null); await load() }} />
      )}
      <ConfirmHost />
    </div>
  )
}

function Kpi({ label, value, tone }: { label: string; value: number; tone?: 'alert' }) {
  return (
    <div className={cn('card-luxury p-4', tone === 'alert' && '!border-status-alert-border')}>
      <p className="kicker !text-[10px]">{label}</p>
      <CountUp value={Number(value) || 0} format={brl}
        className={cn('block font-display text-[22px] md:text-[26px] leading-tight mt-2 tabular-nums', tone === 'alert' ? 'text-status-alert-text' : 'text-ink-700')} />
    </div>
  )
}

function AccountModal({
  account, canManage, onClose, onEdit, onChanged,
}: { account: Account; canManage: boolean; onClose: () => void; onEdit: () => void; onChanged: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [items, setItems] = useState<LedgerItem[] | null>(null)
  const [balance, setBalance] = useState(Number(account.current_balance))
  const [kind, setKind] = useState<'payment' | 'manual_charge' | 'adjustment'>('payment')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingItems, setLoadingItems] = useState(true)

  const loadItems = useCallback(async () => {
    setLoadingItems(true)
    try {
      const { data, error } = await supabase.rpc('city_ledger_account_detail', { p_account_id: account.id })
      const r = data as { ok: boolean; items?: LedgerItem[]; account?: { current_balance: number } } | null
      if (!error && r?.ok) {
        setItems(r.items ?? [])
        if (r.account) setBalance(Number(r.account.current_balance))
      }
    } finally {
      setLoadingItems(false)
    }
  }, [account.id])

  // Extrato carrega ao abrir (o modal monta uma vez por conta).
  useEffect(() => { void loadItems() }, [loadItems])

  async function post() {
    const value = parseFloat(amount.replace(',', '.'))
    if (!value) { toast.error(ERRORS.invalid_amount); return }
    const desc = description.trim() || (kind === 'payment' ? `Pagamento recebido · ${account.name}` : '')
    if (!desc) { toast.error(ERRORS.description_required); return }
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('city_ledger_post_charge', {
        p_account_id: account.id, p_amount: value, p_description: desc, p_source_kind: kind,
        p_source_folio_id: null, p_due_date: null,
      })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) { toast.error(ERRORS[r?.error ?? ''] ?? tt('cl.saveError', 'Não foi possível salvar. Tente de novo em um momento.')); return }
      toast.success(kind === 'payment' ? tt('cl.paymentPosted', 'Pagamento registrado') : tt('cl.posted', 'Lançamento registrado'))
      setAmount(''); setDescription('')
      await loadItems()
      await onChanged()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={account.name} size="lg">
      <div className="space-y-5">
        <div className="flex items-end justify-between gap-3 flex-wrap">
          <div>
            <p className="mono-label">{account.legal_name ?? KIND_LABEL[account.account_kind]}{account.document_number ? ` · ${account.document_number}` : ''}</p>
            <p className="font-display text-[30px] leading-none text-ink-700 tabular-nums mt-2">{brl(balance)}</p>
            <p className="mono-label mt-1">
              {tt('cl.limit', 'Limite')} {Number(account.credit_limit) > 0 ? brl(account.credit_limit) : tt('cl.noLimit', 'sem limite')} · {account.payment_terms_days} {tt('cl.days', 'dias')}
            </p>
          </div>
          {canManage && <button type="button" className="cc-btn-ghost !text-xs" onClick={onEdit}><FileText size={13} strokeWidth={1.5} />{tt('common.edit', 'Editar')}</button>}
        </div>

        {canManage && (
          <div className="rounded-[14px] border border-cc-border p-4 space-y-3">
            <div className="flex gap-1.5 flex-wrap" role="tablist">
              {([
                ['payment', tt('cl.kindPayment', 'Pagamento'), <Banknote key="p" size={13} strokeWidth={1.5} />],
                ['manual_charge', tt('cl.kindCharge', 'Cobrança'), <Receipt key="c" size={13} strokeWidth={1.5} />],
                ['adjustment', tt('cl.kindAdjust', 'Ajuste'), <AlertCircle key="a" size={13} strokeWidth={1.5} />],
              ] as const).map(([k, label, icon]) => (
                <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
                  className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs',
                    kind === k ? 'border-sage-300 bg-sage-50 text-sage-700' : 'border-cc-border text-ink-500')}>
                  {icon}{label}
                </button>
              ))}
            </div>
            <div className="grid gap-2 sm:grid-cols-[140px_1fr_auto]">
              <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00"
                aria-label={tt('cl.amount', 'Valor')} className="input font-mono" />
              <input value={description} onChange={e => setDescription(e.target.value)}
                placeholder={kind === 'payment' ? tt('cl.paymentPlaceholder', 'TED, boleto, Pix…') : kind === 'adjustment' ? tt('cl.adjustPlaceholder', 'Motivo (use valor negativo para abater)') : tt('cl.chargePlaceholder', 'Descrição da cobrança')}
                aria-label={tt('cl.description', 'Descrição')} className="input" />
              <button type="button" onClick={post} disabled={busy} className="cc-btn-secondary">
                {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Plus size={14} strokeWidth={1.5} />}
                {tt('cl.post', 'Lançar')}
              </button>
            </div>
          </div>
        )}

        <div>
          <p className="kicker mb-2">{tt('cl.statement', 'Extrato')}</p>
          {loadingItems && !items ? (
            <div className="space-y-2" aria-busy="true">{[0, 1, 2].map(i => <div key={i} className="h-10 rounded-[14px] skeleton-shimmer" />)}</div>
          ) : (items ?? []).length === 0 ? (
            <EmptyState title={tt('cl.noItems', 'Sem lançamentos.')} className="py-6" />
          ) : (
            <ul className="divide-y divide-cc-border rounded-[14px] border border-cc-border">
              {items!.map(it => (
                <li key={it.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    <span className="block text-ink-700 truncate">{it.description}</span>
                    <span className="block mono-label">
                      {day(it.posted_at)}
                      {it.amount > 0 && it.due_date ? ` · ${tt('cl.dueOn', 'vence')} ${day(it.due_date)}` : ''}
                      {it.amount > 0 && it.paid_at ? ` · ${tt('cl.paid', 'pago')}` : ''}
                      {it.amount > 0 && !it.paid_at && it.paid_amount > 0 ? ` · ${tt('cl.partial', 'parcial')} ${brl(it.paid_amount)}` : ''}
                      {it.posted_by_name ? ` · ${it.posted_by_name}` : ''}
                    </span>
                  </span>
                  <span className={cn('font-mono tabular-nums shrink-0', it.amount < 0 ? 'text-sage-700' : 'text-ink-700',
                    it.amount > 0 && !it.paid_at && it.due_date && it.due_date < new Date().toISOString().slice(0, 10) && 'text-status-alert-text')}>
                    {it.amount < 0 ? '−' : ''}{brl(Math.abs(it.amount))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  )
}

function AccountForm({
  propertyId, initial, onClose, onSaved,
}: { propertyId: string; initial: Partial<Account>; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { tt } = useTheme()
  const [form, setForm] = useState({
    id: initial.id ?? '',
    name: initial.name ?? '',
    legal_name: initial.legal_name ?? '',
    account_kind: initial.account_kind ?? 'company',
    document_number: initial.document_number ?? '',
    email: initial.email ?? '',
    phone: initial.phone ?? '',
    payment_terms_days: String(initial.payment_terms_days ?? 30),
    credit_limit: String(initial.credit_limit ?? 0),
    status: initial.status ?? 'active',
    notes: initial.notes ?? '',
  })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }))

  async function save() {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('city_ledger_account_save', { p_property_id: propertyId, p_account: form })
      const r = data as { ok: boolean; error?: string } | null
      if (error || !r?.ok) { toast.error(ERRORS[r?.error ?? ''] ?? tt('cl.saveError', 'Não foi possível salvar. Tente de novo em um momento.')); return }
      toast.success(tt('cl.accountSaved', 'Conta salva'))
      await onSaved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={form.id ? tt('cl.editAccount', 'Editar conta') : tt('cl.newAccount', 'Nova conta')} size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="cc-btn-ghost">{tt('common.cancel', 'Cancelar')}</button>
          <button type="button" onClick={save} disabled={busy || !form.name.trim()} className="cc-btn-primary">
            {busy ? tt('common.saving', 'Salvando…') : tt('common.save', 'Salvar')}
          </button>
        </div>
      }>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label className="block col-span-2"><span className="cc-label">{tt('cl.name', 'Nome')}</span>
            <input value={form.name} onChange={set('name')} className="input" autoFocus /></label>
          <label className="block col-span-2"><span className="cc-label">{tt('cl.legalName', 'Razão social')}</span>
            <input value={form.legal_name} onChange={set('legal_name')} className="input" /></label>
          <label className="block"><span className="cc-label">{tt('cl.kind', 'Tipo')}</span>
            <select value={form.account_kind} onChange={set('account_kind')} className="input">
              {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select></label>
          <label className="block"><span className="cc-label">CNPJ</span>
            <input value={form.document_number} onChange={set('document_number')} className="input font-mono" placeholder="00.000.000/0000-00" /></label>
          <label className="block"><span className="cc-label">{tt('cl.terms', 'Prazo (dias)')}</span>
            <input type="number" min={0} value={form.payment_terms_days} onChange={set('payment_terms_days')} className="input font-mono" /></label>
          <label className="block"><span className="cc-label">{tt('cl.creditLimit', 'Limite de crédito')}</span>
            <input type="number" min={0} step="100" value={form.credit_limit} onChange={set('credit_limit')} className="input font-mono" /></label>
          <label className="block"><span className="cc-label">E-mail</span>
            <input type="email" value={form.email} onChange={set('email')} className="input" /></label>
          <label className="block"><span className="cc-label">{tt('cl.phone', 'Telefone')}</span>
            <input value={form.phone} onChange={set('phone')} className="input" /></label>
          {form.id && (
            <label className="block col-span-2"><span className="cc-label">{tt('cl.status', 'Situação')}</span>
              <select value={form.status} onChange={set('status')} className="input">
                <option value="active">{tt('cl.active', 'Ativa')}</option>
                <option value="suspended">{tt('cl.suspendedCap', 'Suspensa')}</option>
                <option value="closed">{tt('cl.closedCap', 'Encerrada')}</option>
              </select></label>
          )}
          <label className="block col-span-2"><span className="cc-label">{tt('cl.notes', 'Observações')}</span>
            <textarea value={form.notes} onChange={set('notes')} rows={2} className="input resize-none" /></label>
        </div>
      </div>
    </Modal>
  )
}
