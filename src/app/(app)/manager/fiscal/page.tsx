'use client'

/**
 * /manager/fiscal — NFS-e de hospedagem, NFC-e do restaurante/bar, impostos
 * do folio, FNRH Digital, reforma tributária (IBS/CBS, NFS-e Nacional) e
 * exportação contábil / Omie (migration 125), por propriedade.
 *
 * Dados: fiscal_dashboard · fiscal_invoice_list · fiscal_pending_documents ·
 * fiscal_settings_get (migration 110). Emissão/cancelamento passam pelas
 * rotas /api/billing/nfse/* e /api/fiscal/* (emissor do hotel ou modo
 * demonstração quando não há credenciais).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { BookOpen, ChevronLeft, ChevronRight, FileText, IdCard, Landmark, Loader2, Receipt, RefreshCw, Search, Settings2, UtensilsCrossed } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import { formatDocument } from '@/lib/integrations/fiscal/fnrh-domains'
import {
  DOC_TYPE_LABEL,
  PROVIDER_LABEL,
  TAX_REGIME_LABEL,
  type FiscalDashboard,
  type FiscalDisplayStatus,
  type FiscalInvoiceRow,
  type FiscalSettingsResponse,
  type PendingFbOrder,
  type PendingFolio,
} from '@/lib/integrations/fiscal/types'
import { DemoModeNotice } from '@/components/fiscal/DemoModeNotice'
import { FiscalStatusBadge } from '@/components/fiscal/FiscalStatusBadge'
import { InvoiceDetailModal } from '@/components/fiscal/InvoiceDetailModal'
import { IssueInvoiceModal, type IssueTarget } from '@/components/fiscal/IssueInvoiceModal'
import { FiscalSettingsPanel } from '@/components/fiscal/FiscalSettingsPanel'
import { FnrhPanel } from '@/components/fiscal/FnrhPanel'
import { ReformaPanel } from '@/components/fiscal/ReformaPanel'
import { AccountingPanel } from '@/components/fiscal/AccountingPanel'
import { brl, dateTime, monthLabel, shortDate, ymd } from '@/components/fiscal/format'

type Tab = 'notes' | 'issue' | 'fnrh' | 'accounting' | 'settings'

const TABS: { id: Tab; label: string; icon: typeof Receipt }[] = [
  { id: 'notes', label: 'Notas', icon: Receipt },
  { id: 'issue', label: 'Emitir', icon: FileText },
  { id: 'fnrh', label: 'FNRH', icon: IdCard },
  { id: 'accounting', label: 'Contabilidade', icon: BookOpen },
  { id: 'settings', label: 'Configuração', icon: Settings2 },
]

const STATUS_FILTERS: { id: '' | FiscalDisplayStatus; label: string }[] = [
  { id: '', label: 'Todas' },
  { id: 'issued', label: 'Emitidas' },
  { id: 'processing', label: 'Processando' },
  { id: 'error', label: 'Com erro' },
  { id: 'cancelled', label: 'Canceladas' },
  { id: 'draft', label: 'Em fila' },
]

function firstOfMonth(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

export default function FiscalPage() {
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
  const { tt } = useTheme()
  const propertyId = currentProperty?.id
  const canEdit = currentUser?.role === 'owner' || currentUser?.role === 'manager'

  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Tab>('notes')
  const [month, setMonth] = useState<Date>(firstOfMonth())
  const [docFilter, setDocFilter] = useState<'' | 'nfse' | 'nfce'>('')
  const [statusFilter, setStatusFilter] = useState<'' | FiscalDisplayStatus>('')
  const [query, setQuery] = useState('')

  const [dash, setDash] = useState<FiscalDashboard | null>(null)
  const [invoices, setInvoices] = useState<FiscalInvoiceRow[]>([])
  const [pending, setPending] = useState<{ folios: PendingFolio[]; fb_orders: PendingFbOrder[] }>({ folios: [], fb_orders: [] })
  const [settings, setSettings] = useState<FiscalSettingsResponse | null>(null)

  const [detailId, setDetailId] = useState<string | null>(null)
  const [issueTarget, setIssueTarget] = useState<IssueTarget | null>(null)
  const [syncingAll, setSyncingAll] = useState(false)
  const [deepLinkFolio, setDeepLinkFolio] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const monthYmd = ymd(month)
      const [d, l, p, s] = await Promise.all([
        supabase.rpc('fiscal_dashboard', { p_property_id: propertyId, p_month: monthYmd }),
        supabase.rpc('fiscal_invoice_list', {
          p_property_id: propertyId,
          p_doc_type: docFilter || null,
          p_status: statusFilter || null,
          p_month: monthYmd,
          p_limit: 300,
        }),
        supabase.rpc('fiscal_pending_documents', { p_property_id: propertyId }),
        supabase.rpc('fiscal_settings_get', { p_property_id: propertyId }),
      ])
      if (!d.error && d.data?.ok) setDash(d.data as FiscalDashboard)
      if (!l.error && Array.isArray(l.data)) setInvoices(l.data as FiscalInvoiceRow[])
      if (!p.error && p.data?.ok) setPending({ folios: p.data.folios ?? [], fb_orders: p.data.fb_orders ?? [] })
      if (!s.error && s.data?.ok) setSettings(s.data as FiscalSettingsResponse)
    } finally {
      setLoading(false)
    }
  }, [propertyId, month, docFilter, statusFilter])

  usePageBootstrap(load, setLoading)

  // Deep link: /manager/fiscal?tab=issue&folio=<id> (vindo do folio da reserva)
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const t = sp.get('tab') as Tab | null
    if (t && TABS.some((x) => x.id === t)) setTab(t)
    const f = sp.get('folio')
    if (f) setDeepLinkFolio(f)
  }, [])

  useEffect(() => {
    if (!deepLinkFolio || loading) return
    const folio = pending.folios.find((x) => x.folio_id === deepLinkFolio)
    if (folio) setIssueTarget({ kind: 'nfse', folio })
    else toast(tt('fiscal.page.folioNotPending', 'Este folio não está fechado ou já tem NFS-e.'))
    setDeepLinkFolio(null)
  }, [deepLinkFolio, loading, pending.folios, tt])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return invoices
    return invoices.filter((i) =>
      [i.nf_number, i.customer_name, i.customer_doc_number, i.confirmation_code, i.order_number, i.id]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    )
  }, [invoices, query])

  const processing = invoices.filter((i) => i.display_status === 'processing' || i.display_status === 'cancel_processing')

  const syncProcessing = async () => {
    setSyncingAll(true)
    try {
      for (const inv of processing) {
        await fetch(`/api/fiscal/invoices/${inv.id}`, { cache: 'no-store' }).catch(() => undefined)
      }
      toast.success(tt('fiscal.page.synced', 'Status consultado.'))
      await load()
    } finally {
      setSyncingAll(false)
    }
  }

  const demo = dash?.demo_mode ?? true
  const fnrhDemo = !(dash?.fnrh_integration?.has_credentials ?? false)
  const isCurrentMonth = ymd(month) === ymd(firstOfMonth())

  const kpis = dash
    ? [
        { label: tt('fiscal.kpi.nfse', 'NFS-e emitidas'), value: String(dash.nfse.count), meta: brl(dash.nfse.amount) },
        {
          label: tt('fiscal.kpi.iss', 'ISS do mês'),
          value: brl(dash.nfse.iss),
          meta: dash.nfse.iss_retained ? `${tt('fiscal.kpi.retained', 'retido')} ${brl(dash.nfse.iss_retained)}` : `${tt('fiscal.kpi.regime', 'regime')} ${TAX_REGIME_LABEL[dash.tax_regime ?? ''] ?? '—'}`,
        },
        { label: tt('fiscal.kpi.nfce', 'NFC-e do A&B'), value: String(dash.nfce.count), meta: brl(dash.nfce.amount) },
        {
          label: tt('fiscal.kpi.pending', 'A faturar'),
          value: String(dash.pending.folios + dash.pending.fb_orders),
          meta: `${dash.pending.folios} ${tt('fiscal.kpi.folios', 'folios')} · ${dash.pending.fb_orders} ${tt('fiscal.kpi.orders', 'comandas')}`,
          attention: dash.pending.folios + dash.pending.fb_orders > 0,
        },
        {
          label: tt('fiscal.kpi.serviceFee', 'Taxa de serviço'),
          value: brl(dash.folio_taxes.service_fee),
          meta: dash.folio_taxes.tourism_tax ? `${tt('fiscal.kpi.tourism', 'turismo')} ${brl(dash.folio_taxes.tourism_tax)}` : tt('fiscal.kpi.posted', 'lançada nos folios'),
        },
        {
          label: tt('fiscal.kpi.estimated', 'Tributos estimados'),
          value: brl(dash.estimated_taxes),
          meta: `${tt('fiscal.kpi.on', 'sobre')} ${brl(dash.revenue_invoiced)}`,
        },
        {
          label: 'FNRH',
          value: `${dash.fnrh.sent}/${dash.fnrh.total}`,
          meta: dash.fnrh.missing_reservations
            ? `${dash.fnrh.missing_reservations} ${tt('fiscal.kpi.withoutRecord', 'reservas sem ficha')}`
            : `${dash.fnrh.ready} ${tt('fiscal.kpi.ready', 'prontas')}`,
          attention: dash.fnrh.missing_reservations + dash.fnrh.error > 0,
        },
      ]
    : []

  return (
    <>
      <Header title={tt('fiscal.page.title', 'Fiscal')} />
      <main className="mx-auto max-w-6xl space-y-8 px-4 py-6 md:px-8 md:py-10">
        <Reveal>
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="kicker mb-2">{tt('fiscal.page.kicker', 'Notas, impostos e FNRH')}</p>
              <h1 className="font-display text-[34px] leading-none tracking-[-0.025em] text-ink-700 md:text-[44px]">
                {tt('fiscal.page.title', 'Fiscal')}
              </h1>
              <p className="mt-3 max-w-xl text-sm text-ink-400">
                {tt('fiscal.page.subtitle', 'NFS-e da hospedagem, NFC-e do restaurante e ficha do hóspede, emitidas pelo emissor do hotel.')}
              </p>
            </div>
            <div className="glass-subtle flex items-center gap-3 px-4 py-3">
              <Landmark size={18} strokeWidth={1.5} className="text-sage-500" />
              <div>
                <p className="mono-label">{tt('fiscal.page.issuer', 'Emissor')}</p>
                <p className="mt-1 font-display text-lg leading-none text-ink-700">
                  {demo ? tt('fiscal.demo.label', 'Modo demonstração') : PROVIDER_LABEL[dash?.integration?.provider ?? ''] ?? '—'}
                </p>
              </div>
            </div>
          </div>
        </Reveal>

        {demo && !loading ? <DemoModeNotice /> : null}

        <div className="flex items-center gap-2">
          <button type="button" className="cc-btn-ghost !px-2 !py-1.5" aria-label={tt('fiscal.page.prevMonth', 'Mês anterior')}
            onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))}>
            <ChevronLeft size={16} strokeWidth={1.5} />
          </button>
          <p className="min-w-[140px] text-center font-display text-lg capitalize text-ink-700">{monthLabel(month)}</p>
          <button type="button" className="cc-btn-ghost !px-2 !py-1.5" aria-label={tt('fiscal.page.nextMonth', 'Próximo mês')} disabled={isCurrentMonth}
            onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))}>
            <ChevronRight size={16} strokeWidth={1.5} />
          </button>
        </div>

        {loading && !dash ? (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-24 rounded-[20px] skeleton-shimmer" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            {kpis.map((k) => (
              <div key={k.label} className={cn('card-luxury p-4', k.attention && 'ring-1 ring-status-attention-border')}>
                <p className="mono-label">{k.label}</p>
                <p className="mt-2 font-display text-[22px] leading-none text-ink-700">{k.value}</p>
                <p className="mt-1.5 text-[11px] text-ink-400">{k.meta}</p>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={tt('fiscal.page.sections', 'Seções')}>
          {TABS.map(({ id, label, icon: Ico }) => {
            const badge =
              id === 'issue' ? pending.folios.length + pending.fb_orders.length : id === 'fnrh' ? (dash?.fnrh.missing_reservations ?? 0) + (dash?.fnrh.ready ?? 0) : 0
            return (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                className={cn('inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm transition duration-domus-fast ease-domus',
                  tab === id ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
                <Ico size={15} strokeWidth={1.5} />
                {tt(`fiscal.tab.${id}`, label)}
                {badge ? <span className="rounded-full bg-bone-200 px-1.5 font-mono text-[10px] text-ink-500">{badge}</span> : null}
              </button>
            )
          })}
        </div>

        {tab === 'notes' ? (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] flex-1 md:max-w-xs">
                <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
                <input className="input !pl-9" placeholder={tt('fiscal.notes.search', 'Número, tomador, reserva')} value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <select className="input !w-auto" value={docFilter} onChange={(e) => setDocFilter(e.target.value as '' | 'nfse' | 'nfce')} aria-label={tt('fiscal.notes.docType', 'Tipo')}>
                <option value="">{tt('fiscal.notes.allTypes', 'NFS-e e NFC-e')}</option>
                <option value="nfse">NFS-e</option>
                <option value="nfce">NFC-e</option>
              </select>
              <div className="flex flex-wrap gap-1">
                {STATUS_FILTERS.map((f) => (
                  <button key={f.id} type="button" onClick={() => setStatusFilter(f.id)}
                    className={cn('rounded-full px-3 py-1.5 text-xs transition duration-domus-fast ease-domus',
                      statusFilter === f.id ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}>
                    {tt(`fiscal.notes.filter.${f.id || 'all'}`, f.label)}
                  </button>
                ))}
              </div>
              {processing.length ? (
                <button type="button" className="cc-btn-secondary ml-auto !py-2 !text-xs" onClick={syncProcessing} disabled={syncingAll}>
                  {syncingAll ? <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> : <RefreshCw size={13} strokeWidth={1.5} />}
                  {tt('fiscal.notes.syncProcessing', 'Consultar processando')} ({processing.length})
                </button>
              ) : null}
            </div>

            {loading && !invoices.length ? (
              <div className="space-y-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-16 rounded-[14px] skeleton-shimmer" />
                ))}
              </div>
            ) : filtered.length ? (
              <div className="card-luxury divide-y divide-cc-border/60 overflow-hidden">
                {filtered.map((inv) => (
                  <button key={inv.id} type="button" onClick={() => setDetailId(inv.id)}
                    className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left transition duration-domus-fast ease-domus hover:bg-bone-100/60 md:px-5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full glass-subtle text-sage-500">
                      {inv.doc_type === 'nfse' ? <Receipt size={15} strokeWidth={1.5} /> : <UtensilsCrossed size={15} strokeWidth={1.5} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 text-sm text-ink-700">
                        {DOC_TYPE_LABEL[inv.doc_type]} {inv.nf_number ? `nº ${inv.nf_number}` : ''}
                        <FiscalStatusBadge status={inv.display_status} />
                        {inv.simulated ? <span className="cc-badge-meta">{tt('fiscal.demo.short', 'demonstração')}</span> : null}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-ink-400">
                        {inv.customer_name ?? '—'}
                        {inv.customer_doc_number ? ` · ${formatDocument(inv.customer_doc_type, inv.customer_doc_number)}` : ''}
                        {inv.confirmation_code ? ` · ${inv.confirmation_code}` : ''}
                        {inv.order_number ? ` · ${tt('fiscal.notes.order', 'comanda')} ${inv.order_number}` : ''}
                      </span>
                      {inv.display_status === 'error' && inv.error_message ? (
                        <span className="mt-0.5 block truncate text-[11px] text-status-alert-text">{inv.error_message}</span>
                      ) : null}
                    </span>
                    <span className="text-right">
                      <span className="block font-display text-base text-ink-700">{brl(inv.doc_type === 'nfse' ? inv.service_amount ?? inv.total_amount : inv.total_amount)}</span>
                      <span className="block font-mono text-[10px] text-ink-400">{dateTime(inv.issued_at ?? inv.created_at)}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <EmptyState
                title={query || docFilter || statusFilter ? tt('fiscal.notes.noMatch', 'Nenhuma nota com estes filtros.') : tt('fiscal.notes.empty', 'Nenhuma nota neste mês.')}
                meta={monthLabel(month)}
                action={
                  pending.folios.length || pending.fb_orders.length ? (
                    <button type="button" className="cc-btn-secondary" onClick={() => setTab('issue')}>
                      {tt('fiscal.notes.goIssue', 'Ver pendências')}
                    </button>
                  ) : undefined
                }
              />
            )}
          </section>
        ) : null}

        {tab === 'issue' ? (
          <section className="grid gap-5 lg:grid-cols-2">
            <div className="card-luxury p-5 md:p-6">
              <p className="kicker mb-1">NFS-e</p>
              <h2 className="font-display text-lg text-ink-700">{tt('fiscal.issue.foliosTitle', 'Folios fechados sem nota')}</h2>
              <p className="mono-label mt-1">{tt('fiscal.issue.foliosMeta', 'últimos 90 dias')}</p>
              {pending.folios.length ? (
                <ul className="mt-4 divide-y divide-cc-border/60">
                  {pending.folios.map((f) => (
                    <li key={f.folio_id} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-ink-700">{f.guest_name ?? '—'}</p>
                        <p className="font-mono text-[11px] text-ink-400">
                          {f.confirmation_code} · {shortDate(f.check_in_date)} → {shortDate(f.check_out_date)}
                          {f.last_invoice_status === 'error' ? ` · ${tt('fiscal.issue.lastError', 'última tentativa com erro')}` : ''}
                          {f.last_invoice_status === 'cancelled' ? ` · ${tt('fiscal.issue.lastCancelled', 'nota anterior cancelada')}` : ''}
                        </p>
                      </div>
                      <span className="font-display text-base text-ink-700">{brl(f.total_charges)}</span>
                      <button type="button" className="cc-btn-secondary !py-1.5 !text-xs" onClick={() => setIssueTarget({ kind: 'nfse', folio: f })}>
                        <Receipt size={13} strokeWidth={1.5} /> {tt('fiscal.issue.issue', 'Emitir')}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState className="!py-10" title={tt('fiscal.issue.noFolios', 'Todos os folios fechados têm nota.')} />
              )}
            </div>
            <div className="card-luxury p-5 md:p-6">
              <p className="kicker mb-1">NFC-e</p>
              <h2 className="font-display text-lg text-ink-700">{tt('fiscal.issue.ordersTitle', 'Comandas sem NFC-e')}</h2>
              <p className="mono-label mt-1">{tt('fiscal.issue.ordersMeta', 'restaurante e bar · últimos 45 dias')}</p>
              {pending.fb_orders.length ? (
                <ul className="mt-4 divide-y divide-cc-border/60">
                  {pending.fb_orders.map((o) => (
                    <li key={o.order_id} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-ink-700">
                          {o.outlet ?? 'A&B'} · {tt('fiscal.issue.orderShort', 'comanda')} {o.number}
                        </p>
                        <p className="font-mono text-[11px] text-ink-400">
                          {o.guest_name ?? tt('fiscal.issue.walkIn', 'passante')} · {o.items_count} {tt('fiscal.issue.itemsShort', 'itens')} · {dateTime(o.closed_at)}
                        </p>
                      </div>
                      <span className="font-display text-base text-ink-700">{brl(o.items_total - (o.discount || 0))}</span>
                      <button type="button" className="cc-btn-secondary !py-1.5 !text-xs" onClick={() => setIssueTarget({ kind: 'nfce', order: o })}>
                        <UtensilsCrossed size={13} strokeWidth={1.5} /> {tt('fiscal.issue.issue', 'Emitir')}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState className="!py-10" title={tt('fiscal.issue.noOrders', 'Nenhuma comanda aguardando.')} />
              )}
            </div>
          </section>
        ) : null}

        {tab === 'fnrh' && propertyId ? <FnrhPanel propertyId={propertyId} demo={fnrhDemo} /> : null}

        {tab === 'accounting' && propertyId ? <AccountingPanel propertyId={propertyId} month={month} canEdit={canEdit} /> : null}

        {tab === 'settings' && propertyId ? (
          <div className="space-y-5">
            <FiscalSettingsPanel
              propertyId={propertyId}
              data={settings}
              canEdit={canEdit}
              onSaved={(next) => {
                setSettings(next)
                void load()
              }}
            />
            <ReformaPanel propertyId={propertyId} settings={settings?.settings ?? null} canEdit={canEdit} month={month} onSaved={() => void load()} />
          </div>
        ) : null}
      </main>

      <InvoiceDetailModal invoiceId={detailId} onClose={() => setDetailId(null)} onChanged={load} />
      <IssueInvoiceModal
        target={issueTarget}
        demo={demo}
        onClose={() => setIssueTarget(null)}
        onIssued={() => {
          void load()
        }}
      />
    </>
  )
}
