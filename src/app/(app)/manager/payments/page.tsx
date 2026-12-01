'use client'

/**
 * /manager/payments — recebimentos do hotel.
 *
 * KPIs do período (recebido, pendente, taxa de aprovação, cauções), lista de
 * transações com filtros (status, método, provedor, período, busca), detalhe
 * com linha do tempo, estorno, captura/liberação de caução, confirmação de
 * cobrança de demonstração e conciliação contra o extrato do provedor.
 *
 * Dados: RPCs payment_list / payment_kpis / payment_detail / payment_open_folios
 * (migration 109) + integration_list (106). Ações: /api/payments/* e
 * payment_simulate_paid / payment_reconcile.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import {
  ArrowUpRight,
  Banknote,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  CreditCard,
  Filter,
  History,
  Loader2,
  LockKeyhole,
  Plug,
  Receipt,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  ShieldCheck,
  Undo2,
  XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import { getProviderSpec, type IntegrationSummary } from '@/lib/integrations/registry'
import {
  PAYMENT_METHOD_LABEL,
  PAYMENT_PROVIDER_LABEL,
  formatBRL,
  isOpenStatus,
  toPaymentSnapshot,
  type PaymentStatus,
} from '@/lib/integrations/payments/types'
import { ChargeDialog } from '@/components/payments/ChargeDialog'
import { DepositAuthorizeDialog } from '@/components/payments/DepositAuthorizeDialog'
import { PaymentStatusBadge } from '@/components/payments/PaymentStatusBadge'
import { PaymentInstructions } from '@/components/payments/PaymentInstructions'
import {
  cancelPaymentRequest,
  fetchPayment,
  reconcilePayment,
  refundPaymentRequest,
  simulatePaid,
  type FolioOption,
} from '@/components/payments/api'

// ─── Tipos ────────────────────────────────────────────────────────────

type Row = {
  id: string
  status: PaymentStatus
  method: string
  provider: string | null
  simulated: boolean
  amount: number
  captured_amount: number | null
  refund_amount: number | null
  fee_amount: number | null
  net_amount: number | null
  reference_type: string | null
  folio_id: string | null
  reservation_id: string | null
  folio_item_id: string | null
  authorize_only: boolean
  description: string | null
  card_brand: string | null
  card_last4: string | null
  paid_at: string | null
  reconciled_at: string | null
  error_message: string | null
  created_at: string
  customer_name: string | null
  confirmation_code: string | null
}

type Kpis = {
  from: string
  to: string
  count: number
  received_amount: number
  received_count: number
  refunded_amount: number
  net_received: number
  fees_amount: number
  pending_amount: number
  pending_count: number
  authorized_amount: number
  authorized_count: number
  failed_count: number
  approval_rate: number | null
  avg_ticket: number
  simulated_count: number
  by_method: { method: string; count: number; amount: number }[]
  by_provider: { provider: string; count: number; amount: number }[]
  reconciliation: {
    to_reconcile_count: number
    to_reconcile_amount: number
    reconciled_count: number
    reconciled_amount: number
    unposted_count: number
    gross: number
    fees: number
    net: number
  }
}

type Detail = {
  ok: boolean
  payment: Record<string, unknown>
  reservation: { id: string; confirmation_code: string; guest_name: string | null; payment_status: string; check_in_date: string; check_out_date: string } | null
  folio: { id: string; status: string; balance: number } | null
  reconciled_by_name: string | null
  created_by_name: string | null
  events: {
    id: string
    event_type: string
    source: string
    status_from: string | null
    status_to: string | null
    amount: number | null
    payload: Record<string, unknown>
    created_at: string
    actor_name: string | null
  }[]
}

type PeriodKey = 'today' | '7d' | '30d' | 'month' | 'custom'
type Tab = 'transactions' | 'reconciliation'

// ─── Helpers ──────────────────────────────────────────────────────────

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function periodRange(key: PeriodKey, custom: { from: string; to: string }): { from: string; to: string } {
  const today = new Date()
  if (key === 'custom') return custom
  if (key === 'today') return { from: ymd(today), to: ymd(today) }
  if (key === 'month') return { from: ymd(new Date(today.getFullYear(), today.getMonth(), 1)), to: ymd(today) }
  const days = key === '7d' ? 6 : 29
  return { from: ymd(new Date(today.getTime() - days * 86_400_000)), to: ymd(today) }
}

const dt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

const providerLabel = (p: string | null | undefined) => (p ? PAYMENT_PROVIDER_LABEL[p] ?? p : '—')
const methodLabel = (m: string) => PAYMENT_METHOD_LABEL[m] ?? m
const settled = (r: Pick<Row, 'captured_amount' | 'amount'>) => Number(r.captured_amount ?? r.amount)

const EVENT_LABEL: Record<string, string> = {
  created: 'Cobrança criada',
  provider_created: 'Gerada no provedor',
  create_failed: 'Falha ao gerar no provedor',
  paid: 'Pagamento confirmado',
  authorized: 'Caução autorizada',
  captured: 'Caução capturada',
  released: 'Caução liberada',
  cancelled: 'Cancelada',
  failed: 'Recusada',
  expired: 'Expirada',
  refund: 'Estorno',
  refunded: 'Estornada',
  partially_refunded: 'Estorno parcial',
  simulated_paid: 'Confirmada manualmente (demonstração)',
  simulated_authorized: 'Autorizada manualmente (demonstração)',
  folio_posted: 'Lançada no folio',
  folio_refund_posted: 'Estorno lançado no folio',
  folio_skipped: 'Folio fechado — não lançada',
  reconciled: 'Conferida no extrato',
  unreconciled: 'Conferência desfeita',
  status_ignored: 'Atualização fora de ordem ignorada',
  webhook: 'Aviso do provedor',
  updated: 'Atualizada',
}

const SOURCE_LABEL: Record<string, string> = {
  manager: 'equipe',
  webhook: 'webhook',
  provider: 'provedor',
  simulation: 'demonstração',
  system: 'sistema',
}

const STATUS_FILTERS: { id: 'all' | PaymentStatus | 'refunded_any'; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'pending', label: 'Pendentes' },
  { id: 'authorized', label: 'Cauções' },
  { id: 'paid', label: 'Pagos' },
  { id: 'refunded_any', label: 'Estornados' },
  { id: 'failed', label: 'Recusados' },
  { id: 'expired', label: 'Expirados' },
  { id: 'cancelled', label: 'Cancelados' },
]

// ─── KPI tile ─────────────────────────────────────────────────────────

function KpiTile({
  label,
  value,
  format,
  meta,
  icon,
  tone = 'neutral',
}: {
  label: string
  value: number
  format: (n: number) => string
  meta: string
  icon: React.ReactNode
  tone?: 'neutral' | 'ready' | 'attention' | 'progress'
}) {
  return (
    <div className="card-luxury p-5 flex flex-col gap-3 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <p className="kicker truncate">{label}</p>
        <span
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-full glass-subtle',
            tone === 'ready' && 'text-status-ready-text',
            tone === 'attention' && 'text-status-attention-text',
            tone === 'progress' && 'text-status-progress-text',
            tone === 'neutral' && 'text-ink-400',
          )}
        >
          {icon}
        </span>
      </div>
      <CountUp value={value} format={format} className="font-display text-[30px] md:text-[34px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
      <p className="mono-label truncate">{meta}</p>
    </div>
  )
}

// ─── Página ───────────────────────────────────────────────────────────

export default function PaymentsPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState<Row[]>([])
  const [kpis, setKpis] = useState<Kpis | null>(null)
  const [integration, setIntegration] = useState<IntegrationSummary | null>(null)
  const [folios, setFolios] = useState<FolioOption[]>([])
  const [loadError, setLoadError] = useState(false)

  const [tab, setTab] = useState<Tab>('transactions')
  const [period, setPeriod] = useState<PeriodKey>('30d')
  const [custom, setCustom] = useState(() => periodRange('30d', { from: '', to: '' }))
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]['id']>('all')
  const [method, setMethod] = useState('')
  const [provider, setProvider] = useState('')
  const [search, setSearch] = useState('')

  const [detailId, setDetailId] = useState<string | null>(null)
  const [chargeOpen, setChargeOpen] = useState(false)
  const [depositOpen, setDepositOpen] = useState(false)
  const [depositPaymentId, setDepositPaymentId] = useState<string | undefined>(undefined)

  const range = useMemo(() => periodRange(period, custom), [period, custom])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [list, k, integ, fol] = await Promise.all([
        supabase.rpc('payment_list', {
          p_property_id: propertyId,
          p_status: status === 'all' ? null : status,
          p_method: method || null,
          p_provider: provider || null,
          p_from: range.from || null,
          p_to: range.to || null,
          p_search: null,
          p_limit: 500,
        }),
        supabase.rpc('payment_kpis', { p_property_id: propertyId, p_from: range.from || null, p_to: range.to || null }),
        supabase.rpc('integration_list', { p_property_id: propertyId }),
        supabase.rpc('payment_open_folios', { p_property_id: propertyId }),
      ])
      setLoadError(!!list.error || !!k.error)
      if (!list.error && Array.isArray(list.data)) setRows(list.data as Row[])
      if (!k.error && k.data) setKpis(k.data as Kpis)
      if (!integ.error && Array.isArray(integ.data)) {
        setIntegration(((integ.data as IntegrationSummary[]).find((i) => i.kind === 'payments') ?? null))
      }
      if (!fol.error && Array.isArray(fol.data)) setFolios(fol.data as FolioOption[])
    } finally {
      setLoading(false)
    }
  }, [propertyId, status, method, provider, range.from, range.to])

  usePageBootstrap(load, setLoading)

  // Atalhos: N = nova cobrança, C = caução (fora de campos de texto).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      if (chargeOpen || depositOpen || detailId) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault()
        setChargeOpen(true)
      } else if (e.key === 'c' || e.key === 'C') {
        setDepositPaymentId(undefined)
        setDepositOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [chargeOpen, depositOpen, detailId])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) =>
      [r.customer_name, r.confirmation_code, r.description, r.id, r.card_last4].some((v) => (v ?? '').toLowerCase().includes(q)),
    )
  }, [rows, search])

  const connected = integration && integration.status !== 'disconnected' && integration.secret_keys.length > 0
  const providerName = integration ? getProviderSpec('payments', integration.provider)?.name ?? integration.provider : null
  const firstLoad = loading && !kpis

  const pct = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
  const brl = (n: number) => formatBRL(n)

  return (
    <div className="page-enter">
      <Header title={tt('payments.title', 'Pagamentos')} />
      <main className="mx-auto max-w-[1440px] px-4 md:px-10 py-6 md:py-8 space-y-6">
        {/* Cabeçalho */}
        <Reveal className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
          <div>
            <p className="kicker">{tt('payments.kicker', 'Financeiro · recebimentos')}</p>
            <h1 className="font-display text-[34px] md:text-[44px] leading-[1.02] tracking-[-0.025em] text-ink-700 mt-2">
              {tt('payments.title', 'Pagamentos')}
            </h1>
            <p className="text-sm text-ink-400 mt-2 max-w-xl">
              {tt('payments.subtitle', 'Pix, cartão, boleto e cauções do hotel. Confirmados entram no folio sozinhos.')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {connected ? (
              <Link href="/manager/integrations" className="glass-subtle rounded-full px-4 py-2 inline-flex items-center gap-2 text-xs text-ink-500 hover:text-ink-700 transition duration-mh-fast ease-mh">
                <span className={cn('h-2 w-2 rounded-full', integration?.status === 'connected' ? 'status-dot-green' : integration?.status === 'error' ? 'status-dot-red' : 'status-dot-yellow')} aria-hidden />
                {providerName}
                {integration?.mode === 'sandbox' ? <span className="cc-badge-meta">sandbox</span> : null}
              </Link>
            ) : (
              <Link
                href="/manager/integrations"
                className="rounded-full px-4 py-2 inline-flex items-center gap-2 text-xs border border-status-attention-border bg-status-attention-soft text-status-attention-text hover:opacity-90 transition duration-mh-fast ease-mh"
              >
                <Plug size={14} strokeWidth={1.5} />
                {tt('payments.demoMode', 'Modo demonstração — conecte em Integrações')}
              </Link>
            )}
            <button
              type="button"
              onClick={() => {
                setDepositPaymentId(undefined)
                setDepositOpen(true)
              }}
              className="cc-btn-secondary"
              title={tt('payments.shortcut.deposit', 'Atalho: C')}
            >
              <LockKeyhole size={15} strokeWidth={1.5} />
              {tt('payments.deposit.new', 'Caução')}
            </button>
            <button type="button" onClick={() => setChargeOpen(true)} className="cc-btn-primary" title={tt('payments.shortcut.new', 'Atalho: N')}>
              <Banknote size={15} strokeWidth={1.5} />
              {tt('payments.newCharge', 'Nova cobrança')}
            </button>
          </div>
        </Reveal>

        {/* Período */}
        <Reveal delay={0.04} className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="glass-subtle rounded-full p-1 inline-flex gap-1 overflow-x-auto max-w-full" role="tablist" aria-label={tt('payments.period', 'Período')}>
            {(
              [
                ['today', tt('payments.period.today', 'Hoje')],
                ['7d', tt('payments.period.7d', '7 dias')],
                ['30d', tt('payments.period.30d', '30 dias')],
                ['month', tt('payments.period.month', 'Mês')],
                ['custom', tt('payments.period.custom', 'Personalizado')],
              ] as [PeriodKey, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={period === k}
                onClick={() => setPeriod(k)}
                className={cn(
                  'relative flex-shrink-0 px-4 py-1.5 rounded-full text-sm whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                  period === k ? 'text-ink-700' : 'text-ink-400 hover:text-ink-700',
                )}
              >
                {period === k && (
                  <motion.span layoutId="payments-period-pill" className="absolute inset-0 rounded-full mh-nav-pill" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />
                )}
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
          {period === 'custom' ? (
            <div className="flex items-center gap-2">
              <input type="date" aria-label={tt('payments.from', 'De')} className="input !py-1.5 !text-sm" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
              <span className="text-ink-300 text-sm">—</span>
              <input type="date" aria-label={tt('payments.to', 'Até')} className="input !py-1.5 !text-sm" value={custom.to} min={custom.from} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
            </div>
          ) : null}
          <p className="mono-label md:ml-auto flex items-center gap-2">
            {loading && !firstLoad ? <Loader2 size={12} strokeWidth={1.5} className="animate-spin" /> : null}
            {range.from ? `${range.from.split('-').reverse().join('/')} · ${range.to.split('-').reverse().join('/')}` : ''}
          </p>
        </Reveal>

        {/* KPIs */}
        {firstLoad ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-[132px] rounded-[20px] skeleton-shimmer" />
            ))}
          </div>
        ) : kpis ? (
          <Reveal delay={0.06} className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiTile
              label={tt('payments.kpi.received', 'Recebido')}
              value={Number(kpis.received_amount)}
              format={brl}
              meta={`${kpis.received_count} ${tt('payments.kpi.payments', 'pagamentos')} · ${tt('payments.kpi.net', 'líquido')} ${formatBRL(kpis.net_received)}`}
              icon={<CheckCircle2 size={16} strokeWidth={1.5} />}
              tone="ready"
            />
            <KpiTile
              label={tt('payments.kpi.pending', 'Pendente')}
              value={Number(kpis.pending_amount)}
              format={brl}
              meta={`${kpis.pending_count} ${tt('payments.kpi.open', 'em aberto')}`}
              icon={<CircleDashed size={16} strokeWidth={1.5} />}
              tone="attention"
            />
            <KpiTile
              label={tt('payments.kpi.approval', 'Taxa de aprovação')}
              value={Number(kpis.approval_rate ?? 0)}
              format={pct}
              meta={kpis.approval_rate == null ? tt('payments.kpi.noDecided', 'sem cobranças decididas') : `${kpis.failed_count} ${tt('payments.kpi.failed', 'recusadas ou expiradas')}`}
              icon={<ShieldCheck size={16} strokeWidth={1.5} />}
            />
            <KpiTile
              label={tt('payments.kpi.deposits', 'Cauções ativas')}
              value={Number(kpis.authorized_amount)}
              format={brl}
              meta={`${kpis.authorized_count} ${tt('payments.kpi.authorized', 'autorizadas')}`}
              icon={<LockKeyhole size={16} strokeWidth={1.5} />}
              tone="progress"
            />
          </Reveal>
        ) : null}

        {/* Abas */}
        <div className="glass-subtle rounded-full p-1 inline-flex gap-1" role="tablist">
          {(
            [
              ['transactions', tt('payments.tab.transactions', 'Transações'), <Receipt key="i" size={14} strokeWidth={1.5} />, rows.length],
              ['reconciliation', tt('payments.tab.reconciliation', 'Conciliação'), <Scale key="i" size={14} strokeWidth={1.5} />, kpis?.reconciliation.to_reconcile_count ?? 0],
            ] as [Tab, string, React.ReactNode, number][]
          ).map(([id, label, icon, count]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'relative inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm transition-colors duration-mh-fast ease-mh',
                tab === id ? 'text-ink-700' : 'text-ink-400 hover:text-ink-700',
              )}
            >
              {tab === id && <motion.span layoutId="payments-tab-pill" className="absolute inset-0 rounded-full mh-nav-pill" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
              <span className="relative inline-flex items-center gap-1.5">
                {icon}
                {label}
                {count > 0 ? (
                  <span className={cn('text-[10px] font-mono rounded-full px-1.5 py-px tabular-nums', tab === id ? 'bg-ink-700 text-bone-50' : 'bg-bone-200 text-ink-500')}>{count}</span>
                ) : null}
              </span>
            </button>
          ))}
        </div>

        {loadError ? (
          <p role="alert" className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text">
            {tt('payments.loadError', 'Não foi possível carregar os pagamentos. Tente de novo em um momento.')}
          </p>
        ) : null}

        <div key={tab} className="animate-fade-in">
          {tab === 'transactions' ? (
            <section className="space-y-3">
              {/* Filtros */}
              <div className="card-luxury p-3 flex flex-col xl:flex-row xl:items-center gap-3">
                <div className="relative flex-1 min-w-0">
                  <Search size={15} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none" />
                  <input
                    className="input w-full !pl-10 !py-2 !text-sm"
                    placeholder={tt('payments.searchPh', 'Hóspede, reserva, descrição ou final do cartão')}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label={tt('payments.search', 'Buscar')}
                  />
                </div>
                <div className="flex gap-1 overflow-x-auto">
                  {STATUS_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStatus(f.id)}
                      className={cn(
                        'px-3 py-1.5 rounded-full text-xs whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                        status === f.id ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
                      )}
                    >
                      {tt(`payments.filter.${f.id}`, f.label)}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <label className="sr-only" htmlFor="pay-method">{tt('payments.method', 'Forma de pagamento')}</label>
                  <select id="pay-method" className="input !py-1.5 !text-xs" value={method} onChange={(e) => setMethod(e.target.value)}>
                    <option value="">{tt('payments.allMethods', 'Todos os métodos')}</option>
                    <option value="pix">Pix</option>
                    <option value="card">{tt('payments.method.card', 'Cartão')}</option>
                    <option value="boleto">{tt('payments.method.boleto', 'Boleto')}</option>
                    <option value="auto">{tt('payments.method.auto', 'Link de pagamento')}</option>
                  </select>
                  <label className="sr-only" htmlFor="pay-provider">{tt('payments.provider', 'Provedor')}</label>
                  <select id="pay-provider" className="input !py-1.5 !text-xs" value={provider} onChange={(e) => setProvider(e.target.value)}>
                    <option value="">{tt('payments.allProviders', 'Todos os provedores')}</option>
                    <option value="asaas">Asaas</option>
                    <option value="mercado_pago">Mercado Pago</option>
                    <option value="pagarme">Pagar.me</option>
                    <option value="simulated">{tt('payments.provider.simulated', 'Demonstração')}</option>
                    <option value="manual">Manual</option>
                  </select>
                </div>
              </div>

              {firstLoad ? (
                <div className="space-y-2" aria-busy="true">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-14 rounded-[14px] skeleton-shimmer" />
                  ))}
                </div>
              ) : visible.length === 0 ? (
                <div className="card-luxury">
                  <EmptyState
                    icon={<CreditCard size={26} strokeWidth={1.5} />}
                    title={rows.length === 0 ? tt('payments.empty', 'Nenhuma cobrança no período.') : tt('payments.emptyFilter', 'Nada com esses filtros.')}
                    meta={rows.length === 0 ? tt('payments.emptyMeta', 'nova cobrança · tecla N') : tt('payments.emptyFilterMeta', 'ajuste a busca ou o período')}
                  />
                </div>
              ) : (
                <div className="card-luxury overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="border-b border-bone-200">
                        <tr className="text-left">
                          <th className="px-4 py-3 kicker !text-[10px] font-normal">{tt('payments.col.date', 'Data')}</th>
                          <th className="px-4 py-3 kicker !text-[10px] font-normal">{tt('payments.col.guest', 'Hóspede')}</th>
                          <th className="px-4 py-3 kicker !text-[10px] font-normal hidden md:table-cell">{tt('payments.col.method', 'Método')}</th>
                          <th className="px-4 py-3 kicker !text-[10px] font-normal hidden lg:table-cell">{tt('payments.col.provider', 'Provedor')}</th>
                          <th className="px-4 py-3 kicker !text-[10px] font-normal">{tt('payments.col.status', 'Status')}</th>
                          <th className="px-4 py-3 kicker !text-[10px] font-normal text-right">{tt('payments.col.amount', 'Valor')}</th>
                          <th className="px-2 py-3"><span className="sr-only">{tt('payments.col.open', 'Abrir')}</span></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-bone-100">
                        {visible.map((r) => (
                          <tr
                            key={r.id}
                            onClick={() => setDetailId(r.id)}
                            className="cursor-pointer transition-colors duration-mh-fast ease-mh hover:bg-[var(--glass-tint)]"
                          >
                            <td className="px-4 py-3 font-mono text-[12px] text-ink-400 whitespace-nowrap tabular-nums">{dt(r.paid_at ?? r.created_at)}</td>
                            <td className="px-4 py-3 min-w-[160px]">
                              <p className="text-ink-700 truncate max-w-[240px]">{r.customer_name ?? tt('payments.noGuest', 'Sem hóspede')}</p>
                              <p className="text-[11px] text-ink-400 truncate max-w-[240px]">
                                {r.confirmation_code ?? r.description ?? r.id}
                                {r.authorize_only ? ` · ${tt('payments.depositShort', 'caução')}` : ''}
                              </p>
                            </td>
                            <td className="px-4 py-3 hidden md:table-cell text-ink-600 whitespace-nowrap">
                              {methodLabel(r.method)}
                              {r.card_last4 ? <span className="mono-label ml-2">**** {r.card_last4}</span> : null}
                            </td>
                            <td className="px-4 py-3 hidden lg:table-cell"><span className="mono-label">{providerLabel(r.provider)}</span></td>
                            <td className="px-4 py-3"><PaymentStatusBadge status={r.status} simulated={r.simulated} /></td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <p className="font-display text-[17px] text-ink-700 tabular-nums">{formatBRL(settled(r))}</p>
                              {Number(r.refund_amount ?? 0) > 0 ? (
                                <p className="text-[11px] text-ink-400 tabular-nums">− {formatBRL(r.refund_amount)} {tt('payments.refundedShort', 'estornado')}</p>
                              ) : null}
                            </td>
                            <td className="px-2 py-3 text-ink-300"><ChevronRight size={16} strokeWidth={1.5} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="mono-label px-4 py-3 border-t border-bone-100">
                    {visible.length} {tt('payments.rows', 'cobranças')}
                    {kpis?.simulated_count ? ` · ${kpis.simulated_count} ${tt('payments.demoRows', 'de demonstração')}` : ''}
                  </p>
                </div>
              )}
            </section>
          ) : (
            <ReconciliationPanel
              rows={rows}
              kpis={kpis}
              loading={firstLoad}
              onOpen={setDetailId}
              onChanged={load}
              confirm={confirm}
            />
          )}
        </div>
      </main>

      <PaymentDetailModal
        paymentId={detailId}
        onClose={() => setDetailId(null)}
        onChanged={load}
        onManageDeposit={(id) => {
          setDetailId(null)
          setDepositPaymentId(id)
          setDepositOpen(true)
        }}
        confirm={confirm}
      />

      <ChargeDialog
        open={chargeOpen}
        onClose={() => {
          setChargeOpen(false)
          void load()
        }}
        propertyId={propertyId}
        folios={folios}
        onPaid={() => void load()}
      />

      <DepositAuthorizeDialog
        open={depositOpen}
        onClose={() => {
          setDepositOpen(false)
          setDepositPaymentId(undefined)
          void load()
        }}
        propertyId={propertyId}
        folios={folios}
        paymentId={depositPaymentId}
      />

      <ConfirmHost />
    </div>
  )
}

// ─── Conciliação ──────────────────────────────────────────────────────

type ConfirmFn = ReturnType<typeof useConfirm>['confirm']

function ReconciliationPanel({
  rows,
  kpis,
  loading,
  onOpen,
  onChanged,
  confirm,
}: {
  rows: Row[]
  kpis: Kpis | null
  loading: boolean
  onOpen: (id: string) => void
  onChanged: () => void | Promise<void>
  confirm: ConfirmFn
}) {
  const { tt } = useTheme()
  const [busy, setBusy] = useState<string | null>(null)
  const [onlyPending, setOnlyPending] = useState(true)
  const settledRows = rows.filter((r) => r.status === 'paid' || r.status === 'partially_refunded' || r.status === 'refunded')
  const list = onlyPending ? settledRows.filter((r) => !r.reconciled_at) : settledRows
  const rec = kpis?.reconciliation
  const maxMethod = Math.max(1, ...(kpis?.by_method ?? []).map((m) => Number(m.amount)))

  const toggle = async (r: Row) => {
    setBusy(r.id)
    const res = await reconcilePayment(r.id, !r.reconciled_at)
    setBusy(null)
    if (!res.ok) return toast.error(res.error ?? '')
    toast.success(r.reconciled_at ? tt('payments.rec.undone', 'Conferência desfeita.') : tt('payments.rec.done', 'Conferido.'))
    await onChanged()
  }

  const reconcileAll = async () => {
    const pending = settledRows.filter((r) => !r.reconciled_at)
    if (!pending.length) return
    const ok = await confirm({
      title: `${tt('payments.rec.allTitle', 'Conferir')} ${pending.length} ${tt('payments.rows', 'cobranças')}?`,
      description: tt('payments.rec.allDesc', 'Marque só o que já bateu com o extrato do provedor.'),
      confirmLabel: tt('payments.rec.allCta', 'Conferir todas'),
    })
    if (!ok) return
    setBusy('all')
    let fails = 0
    for (const r of pending) {
      const res = await reconcilePayment(r.id, true, tt('payments.rec.batchNote', 'Conferência em lote'))
      if (!res.ok) fails++
    }
    setBusy(null)
    if (fails) toast.error(`${fails} ${tt('payments.rec.fails', 'não puderam ser conferidas.')}`)
    else toast.success(tt('payments.rec.allDone', 'Tudo conferido.'))
    await onChanged()
  }

  if (loading) {
    return <div className="h-80 rounded-[20px] skeleton-shimmer" aria-busy="true" />
  }

  return (
    <section className="space-y-4">
      <div className="grid gap-3 lg:grid-cols-[1fr_1fr_1fr_1.3fr]">
        <div className="card-luxury p-5">
          <p className="kicker">{tt('payments.rec.toCheck', 'A conferir')}</p>
          <CountUp value={Number(rec?.to_reconcile_amount ?? 0)} format={(n) => formatBRL(n)} className="font-display text-[28px] leading-none text-ink-700 mt-3 block tabular-nums" />
          <p className="mono-label mt-2">{rec?.to_reconcile_count ?? 0} {tt('payments.rows', 'cobranças')}</p>
        </div>
        <div className="card-luxury p-5">
          <p className="kicker">{tt('payments.rec.checked', 'Conferido')}</p>
          <CountUp value={Number(rec?.reconciled_amount ?? 0)} format={(n) => formatBRL(n)} className="font-display text-[28px] leading-none text-ink-700 mt-3 block tabular-nums" />
          <p className="mono-label mt-2">{rec?.reconciled_count ?? 0} {tt('payments.rows', 'cobranças')}</p>
        </div>
        <div className="card-luxury p-5">
          <p className="kicker">{tt('payments.rec.net', 'Líquido do provedor')}</p>
          <CountUp value={Number(rec?.net ?? 0)} format={(n) => formatBRL(n)} className="font-display text-[28px] leading-none text-ink-700 mt-3 block tabular-nums" />
          <p className="mono-label mt-2">{tt('payments.rec.fees', 'taxas')} {formatBRL(rec?.fees ?? 0)} · {tt('payments.rec.gross', 'bruto')} {formatBRL(rec?.gross ?? 0)}</p>
        </div>
        <div className="card-luxury p-5">
          <p className="kicker mb-3">{tt('payments.rec.byMethod', 'Recebido por método')}</p>
          {(kpis?.by_method ?? []).length === 0 ? (
            <p className="text-sm text-ink-400">{tt('payments.rec.noneYet', 'Nada recebido no período.')}</p>
          ) : (
            <ul className="space-y-2.5">
              {(kpis?.by_method ?? []).map((m) => (
                <li key={m.method} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="text-ink-600">{methodLabel(m.method)} <span className="text-ink-300">· {m.count}</span></span>
                    <span className="font-mono text-ink-600 tabular-nums">{formatBRL(m.amount)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-bone-100 overflow-hidden" aria-hidden>
                    <div className="h-full rounded-full bg-sage-500 transition-[width] duration-mh-base ease-mh" style={{ width: `${(Number(m.amount) / maxMethod) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {rec && rec.unposted_count > 0 ? (
        <p className="rounded-[14px] border border-status-attention-border bg-status-attention-soft px-4 py-3 text-sm text-status-attention-text">
          {rec.unposted_count} {tt('payments.rec.unposted', 'pagamento(s) confirmados sem lançamento em folio. Abra o detalhe para ver a reserva.')}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 text-sm text-ink-500 cursor-pointer select-none">
          <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} className="accent-[var(--color-brand)]" />
          <Filter size={14} strokeWidth={1.5} />
          {tt('payments.rec.onlyPending', 'Só o que falta conferir')}
        </label>
        <button type="button" onClick={reconcileAll} disabled={busy !== null || !settledRows.some((r) => !r.reconciled_at)} className="cc-btn-secondary !py-2 !text-xs">
          {busy === 'all' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <CheckCircle2 size={13} strokeWidth={1.5} />}
          {tt('payments.rec.allCta', 'Conferir todas')}
        </button>
      </div>

      {list.length === 0 ? (
        <div className="card-luxury">
          <EmptyState title={tt('payments.rec.empty', 'Nada a conferir.')} meta={tt('payments.rec.emptyMeta', 'extrato em dia')} />
        </div>
      ) : (
        <div className="card-luxury overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-bone-200">
                <tr className="text-left">
                  <th className="px-4 py-3 kicker !text-[10px] font-normal">{tt('payments.col.paidAt', 'Pago em')}</th>
                  <th className="px-4 py-3 kicker !text-[10px] font-normal">{tt('payments.col.guest', 'Hóspede')}</th>
                  <th className="px-4 py-3 kicker !text-[10px] font-normal hidden md:table-cell">{tt('payments.col.provider', 'Provedor')}</th>
                  <th className="px-4 py-3 kicker !text-[10px] font-normal text-right">{tt('payments.col.gross', 'Bruto')}</th>
                  <th className="px-4 py-3 kicker !text-[10px] font-normal text-right hidden sm:table-cell">{tt('payments.col.fee', 'Taxa')}</th>
                  <th className="px-4 py-3 kicker !text-[10px] font-normal text-right hidden sm:table-cell">{tt('payments.col.net', 'Líquido')}</th>
                  <th className="px-4 py-3 kicker !text-[10px] font-normal hidden lg:table-cell">{tt('payments.col.folio', 'Folio')}</th>
                  <th className="px-4 py-3 kicker !text-[10px] font-normal text-right">{tt('payments.col.check', 'Conferência')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-bone-100">
                {list.map((r) => {
                  const gross = settled(r)
                  const fee = Number(r.fee_amount ?? 0)
                  const net = r.net_amount != null ? Number(r.net_amount) : gross - fee
                  return (
                    <tr key={r.id} className="hover:bg-[var(--glass-tint)] transition-colors duration-mh-fast ease-mh">
                      <td className="px-4 py-3 font-mono text-[12px] text-ink-400 whitespace-nowrap tabular-nums">{dt(r.paid_at)}</td>
                      <td className="px-4 py-3">
                        <button type="button" onClick={() => onOpen(r.id)} className="text-left hover:underline underline-offset-2">
                          <span className="text-ink-700">{r.customer_name ?? '—'}</span>
                          <span className="block text-[11px] text-ink-400">{methodLabel(r.method)} · {r.confirmation_code ?? r.id}</span>
                        </button>
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell"><span className="mono-label">{providerLabel(r.provider)}</span></td>
                      <td className="px-4 py-3 text-right font-mono text-[12.5px] text-ink-700 tabular-nums whitespace-nowrap">
                        {formatBRL(gross)}
                        {Number(r.refund_amount ?? 0) > 0 ? <span className="block text-[10.5px] text-ink-400">− {formatBRL(r.refund_amount)}</span> : null}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-[12.5px] text-ink-400 tabular-nums hidden sm:table-cell">{fee ? formatBRL(fee) : '—'}</td>
                      <td className="px-4 py-3 text-right font-mono text-[12.5px] text-ink-700 tabular-nums hidden sm:table-cell">{formatBRL(net)}</td>
                      <td className="px-4 py-3 hidden lg:table-cell">
                        {r.folio_item_id ? (
                          <span className="inline-flex items-center gap-1 text-xs text-status-ready-text"><CheckCircle2 size={13} strokeWidth={1.5} />{tt('payments.posted', 'lançado')}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-status-attention-text"><CircleDashed size={13} strokeWidth={1.5} />{tt('payments.unposted', 'sem folio')}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggle(r)}
                          disabled={busy !== null}
                          aria-pressed={!!r.reconciled_at}
                          className={cn('!py-1.5 !text-xs', r.reconciled_at ? 'cc-btn-ghost' : 'cc-btn-secondary')}
                        >
                          {busy === r.id ? (
                            <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                          ) : r.reconciled_at ? (
                            <CheckCircle2 size={13} strokeWidth={1.5} className="text-status-ready-text" />
                          ) : (
                            <Scale size={13} strokeWidth={1.5} />
                          )}
                          {r.reconciled_at ? tt('payments.rec.checkedShort', 'Conferido') : tt('payments.rec.check', 'Conferir')}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}

// ─── Detalhe ──────────────────────────────────────────────────────────

function PaymentDetailModal({
  paymentId,
  onClose,
  onChanged,
  onManageDeposit,
  confirm,
}: {
  paymentId: string | null
  onClose: () => void
  onChanged: () => void | Promise<void>
  onManageDeposit: (id: string) => void
  confirm: ConfirmFn
}) {
  const { tt } = useTheme()
  const [detail, setDetail] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [refundOpen, setRefundOpen] = useState(false)
  const [refundAmount, setRefundAmount] = useState('')
  const [refundReason, setRefundReason] = useState('')
  const [note, setNote] = useState('')

  const loadDetail = useCallback(async (id: string) => {
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('payment_detail', { p_payment_id: id })
      if (!error && data && (data as Detail).ok) setDetail(data as Detail)
      else setDetail(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    setDetail(null)
    setRefundOpen(false)
    setRefundReason('')
    setNote('')
    if (paymentId) void loadDetail(paymentId)
  }, [paymentId, loadDetail])

  const p = detail ? toPaymentSnapshot(detail.payment) : null
  const raw = detail?.payment ?? {}
  const refundable = p ? Math.max(0, Math.round(((p.capturedAmount ?? p.amount) - p.refundAmount) * 100) / 100) : 0

  const after = async (ok: boolean, msg: string, err?: string) => {
    if (!ok) {
      toast.error(err ?? tt('payments.actionFail', 'Não foi possível concluir. Tente de novo em um momento.'))
      return
    }
    toast.success(msg)
    if (paymentId) await loadDetail(paymentId)
    await onChanged()
  }

  const doSimulate = async () => {
    if (!p) return
    setBusy('simulate')
    const res = await simulatePaid(p.id)
    setBusy(null)
    await after(res.ok, p.authorizeOnly && p.status === 'pending' ? tt('payments.deposit.authorizedToast', 'Caução autorizada.') : tt('payments.markedPaid', 'Pagamento confirmado e lançado no folio.'), res.ok ? undefined : res.error)
  }

  const doCancel = async () => {
    if (!p) return
    const ok = await confirm({
      title: p.status === 'authorized' ? tt('payments.deposit.releaseQ', 'Liberar a caução?') : tt('payments.cancelQ', 'Cancelar esta cobrança?'),
      description: tt('payments.cancelDesc', 'O link deixa de aceitar pagamento.'),
      confirmLabel: p.status === 'authorized' ? tt('payments.deposit.release', 'Liberar caução') : tt('payments.cancelCharge', 'Cancelar cobrança'),
      variant: 'danger',
    })
    if (!ok) return
    setBusy('cancel')
    const res = await cancelPaymentRequest(p.id)
    setBusy(null)
    await after(res.ok, tt('payments.cancelled', 'Cobrança cancelada.'), res.ok ? undefined : res.error)
  }

  const doRefresh = async () => {
    if (!p) return
    setBusy('refresh')
    const res = await fetchPayment(p.id, 'force')
    setBusy(null)
    await after(res.ok, tt('payments.synced', 'Atualizado com o provedor.'), res.ok ? undefined : res.error)
  }

  const doRefund = async () => {
    if (!p) return
    const value = Number(refundAmount.replace(/\./g, '').replace(',', '.'))
    if (!Number.isFinite(value) || value <= 0 || value > refundable + 0.001) {
      toast.error(`${tt('payments.refund.invalid', 'Valor de estorno inválido. Máximo')} ${formatBRL(refundable)}.`)
      return
    }
    const ok = await confirm({
      title: `${tt('payments.refund.q', 'Estornar')} ${formatBRL(value)}?`,
      description: p.simulated
        ? tt('payments.refund.descDemo', 'Cobrança de demonstração: o estorno é só registrado e lançado no folio.')
        : tt('payments.refund.desc', 'O valor volta ao hóspede pelo provedor e o estorno entra no folio.'),
      confirmLabel: tt('payments.refund.cta', 'Estornar'),
      variant: 'danger',
    })
    if (!ok) return
    setBusy('refund')
    const res = await refundPaymentRequest(p.id, value, refundReason.trim() || undefined)
    setBusy(null)
    if (res.ok) setRefundOpen(false)
    await after(res.ok, tt('payments.refund.done', 'Estorno registrado.'), res.ok ? undefined : res.error)
  }

  const doReconcile = async () => {
    if (!p) return
    setBusy('reconcile')
    const res = await reconcilePayment(p.id, !raw.reconciled_at, note.trim() || undefined)
    setBusy(null)
    await after(res.ok, raw.reconciled_at ? tt('payments.rec.undone', 'Conferência desfeita.') : tt('payments.rec.done', 'Conferido.'), res.error)
  }

  const isSettled = p && (p.status === 'paid' || p.status === 'partially_refunded' || p.status === 'refunded')
  const fee = raw.fee_amount != null ? Number(raw.fee_amount) : null
  const net = raw.net_amount != null ? Number(raw.net_amount) : null

  return (
    <Modal open={!!paymentId} onClose={onClose} size="lg" title={tt('payments.detail', 'Detalhe da cobrança')}>
      {loading && !detail ? (
        <div className="space-y-3" aria-busy="true">
          <div className="h-12 w-56 rounded-full skeleton-shimmer" />
          <div className="h-24 rounded-[18px] skeleton-shimmer" />
          <div className="h-40 rounded-[18px] skeleton-shimmer" />
        </div>
      ) : !p || !detail ? (
        <EmptyState title={tt('payments.notFound', 'Cobrança não encontrada.')} meta={paymentId ?? ''} />
      ) : (
        <div className="space-y-6">
          {/* Topo */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="kicker">
                {methodLabel(p.method)} · {providerLabel(p.provider)}
                {p.authorizeOnly ? ` · ${tt('payments.depositShort', 'caução')}` : ''}
              </p>
              <p className="font-display text-[40px] leading-none tracking-[-0.02em] text-ink-700 mt-2 tabular-nums">{formatBRL(p.capturedAmount ?? p.amount)}</p>
              {p.description ? <p className="text-sm text-ink-400 mt-2">{p.description}</p> : null}
            </div>
            <PaymentStatusBadge status={p.status} simulated={p.simulated} size="md" />
          </div>

          {/* Fatos */}
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 text-sm">
            <div>
              <dt className="mono-label">{tt('payments.col.guest', 'Hóspede')}</dt>
              <dd className="text-ink-700 mt-0.5">{p.customerName ?? detail.reservation?.guest_name ?? '—'}</dd>
            </div>
            <div>
              <dt className="mono-label">{tt('payments.reservation', 'Reserva')}</dt>
              <dd className="mt-0.5">
                {detail.reservation ? (
                  <Link href={`/manager/reservations/${detail.reservation.id}`} className="text-ink-700 inline-flex items-center gap-1 hover:underline underline-offset-2">
                    {detail.reservation.confirmation_code}
                    <ArrowUpRight size={13} strokeWidth={1.5} />
                  </Link>
                ) : (
                  <span className="text-ink-400">—</span>
                )}
              </dd>
            </div>
            <div>
              <dt className="mono-label">{tt('payments.col.folio', 'Folio')}</dt>
              <dd className="text-ink-700 mt-0.5">
                {detail.folio ? (
                  <>
                    <span className="font-mono text-[12px]">{detail.folio.id}</span>
                    <span className="block text-[11px] text-ink-400">{tt('payments.balance', 'saldo')} {formatBRL(detail.folio.balance)}</span>
                  </>
                ) : (
                  '—'
                )}
              </dd>
            </div>
            <div>
              <dt className="mono-label">{tt('payments.createdAt', 'Criada')}</dt>
              <dd className="text-ink-700 mt-0.5 font-mono text-[12px]">{dt(p.createdAt)}{detail.created_by_name ? ` · ${detail.created_by_name.split(' ')[0]}` : ''}</dd>
            </div>
            <div>
              <dt className="mono-label">{p.authorizeOnly && !p.paidAt ? tt('payments.authorizedAt', 'Autorizada') : tt('payments.col.paidAt', 'Pago em')}</dt>
              <dd className="text-ink-700 mt-0.5 font-mono text-[12px]">{dt(p.paidAt ?? p.authorizedAt)}</dd>
            </div>
            <div>
              <dt className="mono-label">{tt('payments.card', 'Cartão')}</dt>
              <dd className="text-ink-700 mt-0.5">{p.cardLast4 ? `${(p.cardBrand ?? '').toUpperCase()} **** ${p.cardLast4}` : '—'}</dd>
            </div>
            {fee != null || net != null ? (
              <div>
                <dt className="mono-label">{tt('payments.feeNet', 'Taxa · líquido')}</dt>
                <dd className="text-ink-700 mt-0.5 font-mono text-[12px]">{fee != null ? formatBRL(fee) : '—'} · {net != null ? formatBRL(net) : '—'}</dd>
              </div>
            ) : null}
            {p.refundAmount > 0 ? (
              <div>
                <dt className="mono-label">{tt('payments.refunded', 'Estornado')}</dt>
                <dd className="text-ink-700 mt-0.5 font-mono text-[12px]">{formatBRL(p.refundAmount)}{raw.refund_reason ? ` · ${String(raw.refund_reason)}` : ''}</dd>
              </div>
            ) : null}
            <div>
              <dt className="mono-label">{tt('payments.code', 'Código')}</dt>
              <dd className="text-ink-500 mt-0.5 font-mono text-[11px] break-all">{p.id}</dd>
            </div>
          </dl>

          {p.errorMessage ? (
            <p className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text">{p.errorMessage}</p>
          ) : null}

          {/* Instruções enquanto aberta */}
          {p.status === 'pending' ? <PaymentInstructions payment={p} /> : null}

          {/* Ações */}
          <div className="flex flex-wrap gap-2">
            {p.simulated && isOpenStatus(p.status) && !(p.authorizeOnly && p.status === 'authorized') ? (
              <button type="button" onClick={doSimulate} disabled={busy !== null} className="cc-btn-primary">
                {busy === 'simulate' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <CheckCircle2 size={14} strokeWidth={1.5} />}
                {p.authorizeOnly ? tt('payments.deposit.simulate', 'Simular autorização') : tt('payments.markPaidDemo', 'Marcar como pago (demonstração)')}
              </button>
            ) : null}
            {p.status === 'authorized' ? (
              <button type="button" onClick={() => onManageDeposit(p.id)} className="cc-btn-primary">
                <LockKeyhole size={14} strokeWidth={1.5} />
                {tt('payments.deposit.manage', 'Capturar ou liberar')}
              </button>
            ) : null}
            {(p.status === 'paid' || p.status === 'partially_refunded') && refundable > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setRefundAmount(refundable.toFixed(2).replace('.', ','))
                  setRefundOpen((v) => !v)
                }}
                className="cc-btn-secondary"
              >
                <Undo2 size={14} strokeWidth={1.5} />
                {tt('payments.refund.cta', 'Estornar')}
              </button>
            ) : null}
            {isOpenStatus(p.status) ? (
              <button type="button" onClick={doCancel} disabled={busy !== null} className="cc-btn-ghost">
                {busy === 'cancel' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <XCircle size={14} strokeWidth={1.5} />}
                {p.status === 'authorized' ? tt('payments.deposit.release', 'Liberar caução') : tt('payments.cancelCharge', 'Cancelar cobrança')}
              </button>
            ) : null}
            {!p.simulated && p.provider && p.provider !== 'manual' ? (
              <button type="button" onClick={doRefresh} disabled={busy !== null} className="cc-btn-ghost">
                <RefreshCw size={14} strokeWidth={1.5} className={cn(busy === 'refresh' && 'animate-spin')} />
                {tt('payments.syncProvider', 'Atualizar no provedor')}
              </button>
            ) : null}
          </div>

          {refundOpen ? (
            <div className="glass-subtle rounded-[18px] p-4 space-y-3 animate-scale-in">
              <p className="kicker flex items-center gap-1.5"><RotateCcw size={12} strokeWidth={1.5} />{tt('payments.refund.title', 'Estorno')}</p>
              <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
                <div className="space-y-1.5">
                  <label className="cc-label" htmlFor="refund-amount">{tt('payments.amount', 'Valor')}</label>
                  <input id="refund-amount" inputMode="decimal" className="input w-full tabular-nums" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} />
                  <p className="text-[11px] text-ink-400">{tt('payments.refund.max', 'máximo')} {formatBRL(refundable)}</p>
                </div>
                <div className="space-y-1.5">
                  <label className="cc-label" htmlFor="refund-reason">{tt('payments.refund.reason', 'Motivo')}</label>
                  <input id="refund-reason" className="input w-full" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder={tt('payments.refund.reasonPh', 'Ex.: minibar contestado')} />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setRefundOpen(false)} className="cc-btn-ghost !py-2 !text-xs">{tt('common.cancel', 'Cancelar')}</button>
                <button type="button" onClick={doRefund} disabled={busy !== null} className="cc-btn-attention !py-2 !text-xs">
                  {busy === 'refund' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Undo2 size={13} strokeWidth={1.5} />}
                  {tt('payments.refund.confirm', 'Confirmar estorno')}
                </button>
              </div>
            </div>
          ) : null}

          {/* Conciliação */}
          {isSettled ? (
            <div className="rounded-[18px] border border-bone-200 p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <p className="kicker flex items-center gap-1.5"><Scale size={12} strokeWidth={1.5} />{tt('payments.tab.reconciliation', 'Conciliação')}</p>
                {raw.reconciled_at ? (
                  <span className="mono-label text-status-ready-text">
                    {tt('payments.rec.checkedShort', 'Conferido')} · {dt(String(raw.reconciled_at))}
                    {detail.reconciled_by_name ? ` · ${detail.reconciled_by_name.split(' ')[0]}` : ''}
                  </span>
                ) : (
                  <span className="mono-label">{tt('payments.rec.pendingShort', 'a conferir')}</span>
                )}
              </div>
              {raw.reconciliation_note ? <p className="text-sm text-ink-500">{String(raw.reconciliation_note)}</p> : null}
              <div className="flex flex-col sm:flex-row gap-2">
                {!raw.reconciled_at ? (
                  <input
                    className="input flex-1 !py-2 !text-sm"
                    placeholder={tt('payments.rec.notePh', 'Nota (opcional): extrato, lote, NSU')}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    aria-label={tt('payments.rec.note', 'Nota da conferência')}
                  />
                ) : null}
                <button type="button" onClick={doReconcile} disabled={busy !== null} className={raw.reconciled_at ? 'cc-btn-ghost !py-2 !text-xs' : 'cc-btn-secondary !py-2 !text-xs'}>
                  {busy === 'reconcile' ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <Scale size={13} strokeWidth={1.5} />}
                  {raw.reconciled_at ? tt('payments.rec.undo', 'Desfazer conferência') : tt('payments.rec.checkCta', 'Marcar como conferido')}
                </button>
              </div>
            </div>
          ) : null}

          {/* Linha do tempo */}
          <div>
            <p className="kicker mb-3 flex items-center gap-1.5"><History size={12} strokeWidth={1.5} />{tt('payments.timeline', 'Linha do tempo')}</p>
            {detail.events.length === 0 ? (
              <p className="text-sm text-ink-400">{tt('payments.noEvents', 'Sem eventos.')}</p>
            ) : (
              <ol className="relative space-y-3 pl-5 before:absolute before:left-[5px] before:top-1.5 before:bottom-1.5 before:w-px before:bg-bone-200">
                {detail.events.map((e) => (
                  <li key={e.id} className="relative">
                    <span
                      aria-hidden
                      className={cn(
                        'absolute -left-5 top-1.5 h-[11px] w-[11px] rounded-full border-2 border-[var(--color-surface)]',
                        e.status_to === 'paid' || e.event_type === 'reconciled' || e.event_type === 'folio_posted'
                          ? 'bg-status-ready-dot'
                          : e.status_to === 'failed' || e.event_type === 'create_failed'
                            ? 'bg-status-alert-dot'
                            : e.event_type.includes('refund')
                              ? 'bg-status-progress-dot'
                              : 'bg-ink-200',
                      )}
                    />
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <p className="text-sm text-ink-700">
                        {tt(`payments.event.${e.event_type}`, EVENT_LABEL[e.event_type] ?? e.event_type)}
                        {e.amount != null ? <span className="text-ink-400"> · {formatBRL(e.amount)}</span> : null}
                      </p>
                      <p className="font-mono text-[11px] text-ink-400 tabular-nums">{dt(e.created_at)}</p>
                    </div>
                    <p className="text-[11px] text-ink-400">
                      {SOURCE_LABEL[e.source] ?? e.source}
                      {e.actor_name ? ` · ${e.actor_name.split(' ')[0]}` : ''}
                      {typeof e.payload?.reason === 'string' ? ` · ${e.payload.reason}` : ''}
                      {typeof e.payload?.note === 'string' ? ` · ${e.payload.note}` : ''}
                      {typeof e.payload?.event === 'string' ? ` · ${e.payload.event}` : ''}
                      {typeof e.payload?.error === 'string' ? ` · ${e.payload.error}` : ''}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
