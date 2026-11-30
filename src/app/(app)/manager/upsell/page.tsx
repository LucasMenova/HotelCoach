'use client'

/**
 * /manager/upsell — upsell e portal do hóspede.
 *
 * KPIs (receita, conversão do portal, pedidos, ticket médio) via
 * upsell_dashboard; pedidos com aprovação/recusa/conclusão
 * (upsell_order_set_status — aprovar lança no folio e cria transfer/spa);
 * catálogo (upsell_offer_save / upsell_offer_set_active); aba Portal com
 * envio do link (POST /api/stay/send-link), solicitações e check-outs
 * expressos (stay_portal_candidates / stay_portal_activity).
 */

import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowUpRight, Ban, Check, CheckCircle2, ConciergeBell, DoorOpen, Hourglass, Inbox, Info, Pencil, Plus,
  Power, Receipt, Send, Sparkles, Star, TrendingUp, Wallet, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { StayIcon } from '@/components/stay/icons'
import { OfferEditor, draftFrom, type OfferDraft } from '@/components/stay/OfferEditor'
import { PortalLinkActions } from '@/components/stay/PortalLinkActions'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import type { IntegrationSummary } from '@/lib/integrations/registry'
import {
  CATEGORY_LABEL, ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL, REQUEST_STATUS_LABEL, UNIT_LABEL, WINDOW_LABEL, brl,
  type PortalActivity, type PortalCandidate, type UpsellDashboard, type UpsellOffer, type UpsellOrderRow,
  type UpsellOrderStatus,
} from '@/lib/stay/types'

type Tab = 'orders' | 'catalog' | 'portal'
type OrderFilter = 'all' | UpsellOrderStatus

const fmtDateTime = (ts: string) =>
  new Date(ts).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).replace('.', '')
const fmtDay = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' }).replace('.', '')
const firstName = (n: string | null) => (n ?? '').trim().split(' ')[0] || '—'

const ORDER_TONE: Record<UpsellOrderStatus, string> = {
  requested: 'cc-badge-attention',
  confirmed: 'cc-badge-passive',
  fulfilled: 'cc-badge-passive',
  declined: 'cc-badge-meta',
  cancelled: 'cc-badge-meta',
}

export default function UpsellPage() {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const { tt } = useTheme()
  const { confirm, ConfirmHost } = useConfirm()

  const [loading, setLoading] = useState(true)
  const [days, setDays] = useState(30)
  const [tab, setTab] = useState<Tab>('orders')
  const [filter, setFilter] = useState<OrderFilter>('all')
  const [dash, setDash] = useState<UpsellDashboard | null>(null)
  const [orders, setOrders] = useState<UpsellOrderRow[]>([])
  const [offers, setOffers] = useState<UpsellOffer[]>([])
  const [candidates, setCandidates] = useState<PortalCandidate[]>([])
  const [activity, setActivity] = useState<PortalActivity>({ requests: [], checkouts: [] })
  const [integrations, setIntegrations] = useState<IntegrationSummary[]>([])
  const [roomTypes, setRoomTypes] = useState<{ id: string; name: string }[]>([])
  const [spa, setSpa] = useState<{ id: string; name: string; price: number }[]>([])

  const [detail, setDetail] = useState<UpsellOrderRow | null>(null)
  const [declining, setDeclining] = useState<UpsellOrderRow | null>(null)
  const [note, setNote] = useState('')
  const [acting, setActing] = useState<string | null>(null)
  const [editor, setEditor] = useState<{ open: boolean; draft: OfferDraft }>({ open: false, draft: draftFrom(null) })

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [d, o, of, c, a, i, rt, sp] = await Promise.all([
        supabase.rpc('upsell_dashboard', { p_property_id: propertyId, p_days: days }),
        supabase.rpc('upsell_list_orders', { p_property_id: propertyId, p_status: null, p_reservation_id: null, p_limit: 200 }),
        supabase.rpc('upsell_offer_list', { p_property_id: propertyId }),
        supabase.rpc('stay_portal_candidates', { p_property_id: propertyId }),
        supabase.rpc('stay_portal_activity', { p_property_id: propertyId, p_limit: 40 }),
        supabase.rpc('integration_list', { p_property_id: propertyId }),
        supabase.from('room_types').select('id, name').eq('property_id', propertyId).eq('active', true).order('display_order'),
        supabase.from('spa_treatments').select('id, name, price').eq('property_id', propertyId).eq('active', true).order('sort_order'),
      ])
      if (!d.error && d.data) setDash(d.data as UpsellDashboard)
      if (!o.error && Array.isArray(o.data)) setOrders(o.data as UpsellOrderRow[])
      if (!of.error && Array.isArray(of.data)) setOffers(of.data as UpsellOffer[])
      if (!c.error && Array.isArray(c.data)) setCandidates(c.data as PortalCandidate[])
      if (!a.error && a.data) setActivity(a.data as PortalActivity)
      if (!i.error && Array.isArray(i.data)) setIntegrations(i.data as IntegrationSummary[])
      if (!rt.error && rt.data) setRoomTypes(rt.data as { id: string; name: string }[])
      if (!sp.error && sp.data) setSpa(sp.data as { id: string; name: string; price: number }[])
    } finally {
      setLoading(false)
    }
  }, [propertyId, days])

  usePageBootstrap(load, setLoading)

  const paymentsLive = useMemo(() => {
    const p = integrations.find((x) => x.kind === 'payments')
    return !!p && p.status !== 'disconnected' && p.secret_keys.length > 0
  }, [integrations])
  const messagingLive = useMemo(
    () => integrations.some((x) => x.kind.startsWith('messaging_') && x.status !== 'disconnected' && x.secret_keys.length > 0),
    [integrations],
  )

  const filtered = filter === 'all' ? orders : orders.filter((o) => o.status === filter)
  const counts = useMemo(() => {
    const m: Record<string, number> = { all: orders.length }
    orders.forEach((o) => (m[o.status] = (m[o.status] ?? 0) + 1))
    return m
  }, [orders])
  const maxCat = Math.max(1, ...(dash?.by_category ?? []).map((c) => Number(c.revenue)))

  const setStatus = async (o: UpsellOrderRow, status: UpsellOrderStatus, staffNote?: string) => {
    setActing(`${o.id}:${status}`)
    try {
      const { data, error } = await supabase.rpc('upsell_order_set_status', {
        p_order_id: o.id,
        p_status: status,
        p_note: staffNote ?? null,
      })
      const r = data as { ok: boolean; error?: string; folio_voided?: boolean } | null
      if (error || !r?.ok) {
        toast.error(
          r?.error === 'paid_online_refund_required'
            ? tt('upsell.err.refund', 'Pedido pago online: faça o reembolso no gateway antes de cancelar.')
            : r?.error === 'invalid_transition'
              ? tt('upsell.err.transition', 'Este pedido já mudou de status. Atualize a página.')
              : tt('upsell.err.generic', 'Não foi possível salvar. Tente de novo em um momento.'),
        )
        return false
      }
      toast.success(
        status === 'confirmed'
          ? tt('upsell.ok.confirmed', 'Aprovado e lançado no folio.')
          : status === 'declined'
            ? tt('upsell.ok.declined', 'Pedido recusado. O hóspede vê a resposta no portal.')
            : status === 'fulfilled'
              ? tt('upsell.ok.fulfilled', 'Pedido concluído.')
              : r.folio_voided
                ? tt('upsell.ok.cancelledVoided', 'Cancelado e estornado no folio.')
                : tt('upsell.ok.cancelled', 'Pedido cancelado.'),
      )
      setDetail(null)
      await load()
      return true
    } finally {
      setActing(null)
    }
  }

  const cancelOrder = async (o: UpsellOrderRow) => {
    const ok = await confirm({
      title: tt('upsell.cancelTitle', 'Cancelar este pedido?'),
      description: o.folio_item_id
        ? tt('upsell.cancelBodyFolio', 'O lançamento no folio é estornado. A operação fica registrada na auditoria.')
        : tt('upsell.cancelBody', 'O hóspede vê o pedido como cancelado no portal.'),
      confirmLabel: tt('upsell.cancelConfirm', 'Cancelar pedido'),
      variant: 'danger',
    })
    if (ok) await setStatus(o, 'cancelled')
  }

  const saveOffer = async (d: OfferDraft): Promise<boolean> => {
    if (!propertyId) return false
    const { data, error } = await supabase.rpc('upsell_offer_save', {
      p_property_id: propertyId,
      p_offer: {
        id: d.id ?? null,
        category: d.category,
        title: d.title,
        description: d.description,
        price: d.price,
        pricing_unit: d.pricing_unit,
        display_window: d.display_window,
        show_days_before: d.show_days_before,
        min_nights: d.min_nights,
        max_quantity: d.max_quantity,
        max_per_stay: d.max_per_stay,
        requires_approval: d.requires_approval,
        eligible_room_type_ids: d.eligible_room_type_ids,
        target_room_type_id: d.target_room_type_id || null,
        spa_treatment_id: d.spa_treatment_id || null,
        icon: d.icon,
        terms: d.terms,
        metadata: d.metadata,
        active: d.active,
        sort_order: d.sort_order,
      },
    })
    const r = data as { ok: boolean; error?: string } | null
    if (error || !r?.ok) {
      toast.error(
        r?.error === 'title_required'
          ? tt('upsell.err.title', 'Informe o título.')
          : r?.error === 'invalid_price'
            ? tt('upsell.err.price', 'Informe um preço válido.')
            : error?.code === '42501'
              ? tt('upsell.err.forbidden', 'Só gerente ou proprietário edita o catálogo.')
              : tt('upsell.err.generic', 'Não foi possível salvar. Tente de novo em um momento.'),
      )
      return false
    }
    toast.success(tt('upsell.ok.offerSaved', 'Oferta salva.'))
    await load()
    return true
  }

  const toggleOffer = async (o: UpsellOffer) => {
    setActing(`offer:${o.id}`)
    const { error } = await supabase.rpc('upsell_offer_set_active', { p_offer_id: o.id, p_active: !o.active })
    setActing(null)
    if (error) {
      toast.error(tt('upsell.err.generic', 'Não foi possível salvar. Tente de novo em um momento.'))
      return
    }
    toast.success(o.active ? tt('upsell.ok.offerOff', 'Oferta pausada.') : tt('upsell.ok.offerOn', 'Oferta ativa no portal.'))
    await load()
  }

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'orders', label: tt('upsell.tab.orders', 'Pedidos'), count: dash?.pending_approval },
    { key: 'catalog', label: tt('upsell.tab.catalog', 'Catálogo'), count: offers.filter((o) => o.active).length },
    { key: 'portal', label: tt('upsell.tab.portal', 'Portal do hóspede'), count: dash?.requests_open },
  ]

  return (
    <>
      <Header title={tt('upsell.header', 'Upsell e portal')} />
      <main className="mx-auto max-w-6xl space-y-8 px-4 py-6 md:px-8 md:py-10">
        <Reveal>
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="kicker mb-2">{tt('upsell.kicker', 'Receita extra · portal do hóspede')}</p>
              <h1 className="font-display text-[34px] leading-none tracking-[-0.025em] text-ink-700 md:text-[44px]">
                {tt('upsell.title', 'Upsell')}
              </h1>
              <p className="mt-3 max-w-xl text-sm text-ink-400">
                {tt('upsell.subtitle', 'Ofertas antes da chegada e durante a estadia, pedidos ao quarto e check-out expresso em um link por reserva.')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(!paymentsLive || !messagingLive) && !loading ? (
                <Link href="/manager/integrations" className="glass-subtle inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs text-ink-500 hover:text-ink-700">
                  <Info size={13} strokeWidth={1.5} />
                  {tt('upsell.demo', 'Modo demonstração')}
                  <span className="text-ink-300">·</span>
                  {!paymentsLive && !messagingLive
                    ? tt('upsell.demoBoth', 'pagamentos e mensagens simulados')
                    : !paymentsLive
                      ? tt('upsell.demoPay', 'pagamentos simulados')
                      : tt('upsell.demoMsg', 'mensagens simuladas')}
                  <ArrowUpRight size={12} strokeWidth={1.5} />
                </Link>
              ) : null}
              <div className="flex rounded-full border border-bone-200 p-1" role="radiogroup" aria-label={tt('upsell.period', 'Período')}>
                {[7, 30, 90].map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={days === n}
                    onClick={() => setDays(n)}
                    className={cn('rounded-full px-3 py-1 text-xs transition', days === n ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}
                  >
                    {n}d
                  </button>
                ))}
              </div>
            </div>
          </div>
        </Reveal>

        {/* KPIs */}
        {loading && !dash ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-32 rounded-[20px] skeleton-shimmer" />
            ))}
          </div>
        ) : dash ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi
              icon={Wallet}
              label={tt('upsell.kpi.revenue', 'Receita de upsell')}
              value={Number(dash.revenue)}
              format={(n) => brl(n)}
              meta={`${dash.orders_sold} ${tt('upsell.kpi.sold', 'vendidos')} · ${dash.period_days}d`}
            />
            <Kpi
              icon={TrendingUp}
              label={tt('upsell.kpi.conversion', 'Conversão do portal')}
              value={Number(dash.conversion_rate)}
              format={(n) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}
              meta={`${dash.converted_reservations} ${tt('upsell.kpi.of', 'de')} ${dash.portals_opened} ${tt('upsell.kpi.opened', 'portais abertos')}`}
            />
            <Kpi
              icon={Inbox}
              label={tt('upsell.kpi.orders', 'Pedidos')}
              value={dash.orders}
              meta={
                dash.pending_approval > 0
                  ? `${dash.pending_approval} ${tt('upsell.kpi.pending', 'aguardam aprovação')}`
                  : tt('upsell.kpi.noPending', 'nada aguardando')
              }
              attention={dash.pending_approval > 0}
            />
            <Kpi
              icon={Receipt}
              label={tt('upsell.kpi.ticket', 'Ticket médio')}
              value={Number(dash.avg_ticket)}
              format={(n) => brl(n)}
              meta={`${dash.portals_sent} ${tt('upsell.kpi.sent', 'links enviados')}`}
            />
          </div>
        ) : null}

        {dash ? (
          <Reveal delay={0.05}>
            <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
              <div className="card-luxury p-5">
                <p className="mono-label mb-4">{tt('upsell.byCategory', 'Receita por categoria')}</p>
                {dash.by_category.length === 0 ? (
                  <p className="text-sm text-ink-400">{tt('upsell.byCategoryEmpty', 'Nenhuma venda no período.')}</p>
                ) : (
                  <ul className="space-y-3">
                    {dash.by_category.map((c) => (
                      <li key={c.category}>
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="text-ink-600">{tt(`upsell.cat.${c.category}`, CATEGORY_LABEL[c.category])}</span>
                          <span className="font-mono tabular-nums text-ink-700">
                            {brl(Number(c.revenue))} <span className="text-ink-300">· {c.orders}</span>
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-700/[0.06]">
                          <div
                            className="h-full rounded-full bg-sage-500 transition-[width] duration-700 ease-out"
                            style={{ width: `${Math.max(4, (Number(c.revenue) / maxCat) * 100)}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="grid grid-cols-3 gap-3 lg:grid-cols-1">
                <MiniStat icon={ConciergeBell} label={tt('upsell.mini.requests', 'Solicitações abertas')} value={String(dash.requests_open)} />
                <MiniStat icon={DoorOpen} label={tt('upsell.mini.express', 'Check-outs expressos')} value={String(dash.express_checkouts)} />
                <MiniStat icon={Star} label={tt('upsell.mini.nps', 'NPS médio no check-out')} value={dash.avg_nps != null ? String(dash.avg_nps) : '—'} />
              </div>
            </div>
          </Reveal>
        ) : null}

        {/* Abas */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1 rounded-full border border-bone-200 p-1" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={cn('flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm transition', tab === t.key ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700')}
              >
                {t.label}
                {t.count ? <span className="font-mono text-[10px] tabular-nums text-ink-300">{t.count}</span> : null}
              </button>
            ))}
          </div>
          {tab === 'catalog' ? (
            <button type="button" className="cc-btn-primary" onClick={() => setEditor({ open: true, draft: draftFrom(null) })}>
              <Plus size={14} strokeWidth={1.5} />
              {tt('upsell.newOffer', 'Nova oferta')}
            </button>
          ) : null}
        </div>

        {tab === 'orders' ? (
          <section className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {(['all', 'requested', 'confirmed', 'fulfilled', 'declined', 'cancelled'] as OrderFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={cn('rounded-full px-3 py-1.5 text-xs transition', filter === f ? 'mh-nav-pill text-ink-700' : 'border border-bone-200 text-ink-400 hover:text-ink-700')}
                >
                  {f === 'all' ? tt('upsell.filter.all', 'Todos') : tt(`upsell.status.${f}`, ORDER_STATUS_LABEL[f])}
                  <span className="ml-1.5 font-mono text-[10px] text-ink-300">{counts[f] ?? 0}</span>
                </button>
              ))}
            </div>

            {loading && orders.length === 0 ? (
              <div className="space-y-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-20 rounded-[18px] skeleton-shimmer" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<Sparkles size={22} strokeWidth={1.5} />}
                title={filter === 'requested' ? tt('upsell.empty.pending', 'Nada aguarda aprovação.') : tt('upsell.empty.orders', 'Nenhum pedido aqui.')}
                meta={tt('upsell.empty.meta', 'pedidos chegam pelo portal do hóspede')}
              />
            ) : (
              <ul className="space-y-2">
                {filtered.map((o) => (
                  <li key={o.id} className="card-luxury flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                    <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setDetail(o)}>
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full glass-subtle text-sage-500">
                        <StayIcon name={o.icon} size={17} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-ink-700">{o.title}</span>
                        <span className="block truncate text-xs text-ink-400">
                          {firstName(o.guest_name)} · {o.confirmation_code}
                          {o.room_number ? ` · ${tt('upsell.room', 'qto')} ${o.room_number}` : ''}
                          {' · '}
                          {o.stay_phase === 'pre_arrival' ? tt('upsell.phase.pre', 'pré-chegada') : tt('upsell.phase.in', 'na estadia')}
                        </span>
                        <span className="block font-mono text-[10.5px] text-ink-300">
                          {fmtDateTime(o.created_at)}
                          {o.requested_for ? ` · ${tt('upsell.for', 'para')} ${fmtDateTime(o.requested_for)}` : ''}
                        </span>
                      </span>
                    </button>
                    <div className="flex items-center justify-between gap-3 sm:justify-end">
                      <div className="text-right">
                        <p className="font-mono text-sm tabular-nums text-ink-700">{brl(Number(o.total_amount))}</p>
                        <p className="text-[10.5px] text-ink-400">{tt(`stay.payment.${o.payment_status}`, PAYMENT_STATUS_LABEL[o.payment_status])}</p>
                      </div>
                      <span className={ORDER_TONE[o.status]}>{tt(`upsell.status.${o.status}`, ORDER_STATUS_LABEL[o.status])}</span>
                      <OrderActions
                        o={o}
                        acting={acting}
                        onApprove={() => setStatus(o, 'confirmed')}
                        onDecline={() => {
                          setNote('')
                          setDeclining(o)
                        }}
                        onFulfill={() => setStatus(o, 'fulfilled')}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {tab === 'catalog' ? (
          <section>
            {offers.length === 0 && !loading ? (
              <EmptyState
                icon={<Sparkles size={22} strokeWidth={1.5} />}
                title={tt('upsell.empty.catalog', 'Nenhuma oferta no catálogo.')}
                meta={tt('upsell.empty.catalogMeta', 'crie a primeira em “Nova oferta”')}
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {offers.map((o) => (
                  <article key={o.id} className={cn('card-luxury flex flex-col gap-4 p-5', !o.active && 'opacity-60')}>
                    <div className="flex items-start gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full glass-subtle text-sage-500">
                        <StayIcon name={o.icon} size={18} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="mono-label">{tt(`upsell.cat.${o.category}`, CATEGORY_LABEL[o.category])}</p>
                        <h2 className="font-display text-lg leading-tight text-ink-700">{o.title}</h2>
                        {o.description ? <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-400">{o.description}</p> : null}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <span className="cc-badge-meta">{tt(`upsell.window.${o.display_window}`, WINDOW_LABEL[o.display_window])}</span>
                      {o.requires_approval ? (
                        <span className="cc-badge-meta">
                          <Hourglass size={11} strokeWidth={1.5} />
                          {tt('upsell.approval', 'Sob aprovação')}
                        </span>
                      ) : (
                        <span className="cc-badge-passive">
                          <Check size={11} strokeWidth={1.5} />
                          {tt('upsell.instant', 'Instantânea')}
                        </span>
                      )}
                      {o.target_room_type_name ? <span className="cc-badge-meta">→ {o.target_room_type_name}</span> : null}
                      {o.spa_treatment_name ? <span className="cc-badge-meta">{o.spa_treatment_name}</span> : null}
                    </div>
                    <div className="mt-auto flex items-end justify-between gap-3">
                      <div>
                        <p className="font-display text-[22px] leading-none text-ink-700">{brl(Number(o.price))}</p>
                        <p className="mt-1 text-[11px] text-ink-400">{tt(`stay.unit.${o.pricing_unit}`, UNIT_LABEL[o.pricing_unit])}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono text-xs tabular-nums text-ink-600">{brl(Number(o.revenue))}</p>
                        <p className="text-[10.5px] text-ink-400">{o.orders_count} {tt('upsell.ordersShort', 'pedidos')}</p>
                      </div>
                    </div>
                    <div className="flex gap-2 border-t border-bone-200 pt-3">
                      <button type="button" className="cc-btn-secondary !py-1.5 !text-xs" onClick={() => setEditor({ open: true, draft: draftFrom(o) })}>
                        <Pencil size={12} strokeWidth={1.5} />
                        {tt('upsell.edit', 'Editar')}
                      </button>
                      <button type="button" className="cc-btn-ghost !py-1.5 !text-xs" disabled={acting === `offer:${o.id}`} onClick={() => toggleOffer(o)}>
                        <Power size={12} strokeWidth={1.5} />
                        {o.active ? tt('upsell.pause', 'Pausar') : tt('upsell.activate', 'Ativar')}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {tab === 'portal' ? (
          <section className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
            <div className="card-luxury p-5">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <p className="mono-label">{tt('upsell.portal.send', 'Enviar link do portal')}</p>
                  <p className="mt-1 text-xs text-ink-400">{tt('upsell.portal.sendSub', 'Hospedados e chegadas dos próximos 30 dias.')}</p>
                </div>
                <Send size={16} strokeWidth={1.5} className="text-ink-300" />
              </div>
              {candidates.length === 0 ? (
                <EmptyState title={tt('upsell.portal.noCandidates', 'Nenhuma reserva ativa.')} meta={tt('upsell.portal.noCandidatesMeta', 'chegadas aparecem até 30 dias antes')} className="!py-8" />
              ) : (
                <ul className="divide-y divide-bone-200">
                  {candidates.map((c) => (
                    <li key={c.reservation_id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="truncate text-sm text-ink-700">
                          <Link href={`/manager/reservations/${c.reservation_id}`} className="hover:underline">{c.guest_name ?? c.confirmation_code}</Link>
                        </p>
                        <p className="truncate font-mono text-[10.5px] text-ink-400">
                          {c.phase === 'in_stay'
                            ? `${tt('upsell.portal.inHouse', 'hospedado')}${c.room_number ? ` · ${tt('upsell.room', 'qto')} ${c.room_number}` : ''}`
                            : `${tt('upsell.portal.arrives', 'chega')} ${fmtDay(c.check_in_date)}`}
                          {' · '}
                          {c.has_link
                            ? c.open_count
                              ? `${tt('upsell.portal.opened', 'aberto')} ${c.open_count}x`
                              : c.sent_at
                                ? `${tt('upsell.portal.sentAt', 'enviado')} ${fmtDateTime(c.sent_at)}`
                                : tt('upsell.portal.linkReady', 'link gerado')
                            : tt('upsell.portal.noLink', 'sem link')}
                          {c.orders_count ? ` · ${c.orders_count} ${tt('upsell.ordersShort', 'pedidos')}` : ''}
                        </p>
                      </div>
                      <PortalLinkActions reservationId={c.reservation_id} hasPhone={c.has_phone} hasEmail={c.has_email} onSent={() => load()} />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-6">
              <div className="card-luxury p-5">
                <p className="mono-label mb-3">{tt('upsell.portal.requests', 'Solicitações pelo portal')}</p>
                {activity.requests.length === 0 ? (
                  <p className="text-sm text-ink-400">{tt('upsell.portal.noRequests', 'Nenhuma solicitação ainda.')}</p>
                ) : (
                  <ul className="divide-y divide-bone-200">
                    {activity.requests.slice(0, 12).map((r) => (
                      <li key={r.id} className="flex items-center gap-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm text-ink-700">
                            {r.room_number ? `${tt('upsell.room', 'qto')} ${r.room_number} · ` : ''}
                            {r.label}
                          </p>
                          <p className="truncate font-mono text-[10.5px] text-ink-400">
                            {firstName(r.guest_name)} · {fmtDateTime(r.created_at)}
                            {r.note ? ` · ${r.note}` : ''}
                          </p>
                        </div>
                        {r.linked_entity_type ? (
                          <Link
                            href={r.linked_entity_type === 'maintenance_ticket' ? '/manager/maintenance' : '/manager/housekeeping'}
                            className="shrink-0 text-ink-300 hover:text-ink-700"
                            aria-label={tt('upsell.portal.openTask', 'Abrir tarefa')}
                          >
                            <ArrowUpRight size={14} strokeWidth={1.5} />
                          </Link>
                        ) : null}
                        <span className={r.status === 'done' ? 'cc-badge-passive' : r.status === 'open' ? 'cc-badge-attention' : 'cc-badge-meta'}>
                          {tt(`stay.request.${r.status}`, REQUEST_STATUS_LABEL[r.status])}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="card-luxury p-5">
                <p className="mono-label mb-3">{tt('upsell.portal.checkouts', 'Check-outs expressos')}</p>
                {activity.checkouts.length === 0 ? (
                  <p className="text-sm text-ink-400">{tt('upsell.portal.noCheckouts', 'Nenhum check-out pelo portal ainda.')}</p>
                ) : (
                  <ul className="divide-y divide-bone-200">
                    {activity.checkouts.slice(0, 10).map((c) => (
                      <li key={c.id} className="py-2.5">
                        <div className="flex items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm text-ink-700">
                              <Link href={`/manager/reservations/${c.reservation_id}`} className="hover:underline">{c.guest_name ?? c.confirmation_code}</Link>
                              {c.room_number ? <span className="text-ink-400"> · {tt('upsell.room', 'qto')} {c.room_number}</span> : null}
                            </p>
                            <p className="truncate font-mono text-[10.5px] text-ink-400">
                              {fmtDateTime(c.completed_at ?? c.requested_at ?? c.updated_at)}
                              {Number(c.amount_paid) > 0 ? ` · ${brl(Number(c.amount_paid))} ${tt('upsell.portal.paid', 'pagos')}` : ''}
                              {c.settle_at_desk ? ` · ${tt('upsell.portal.atDesk', 'saldo na recepção')} ${brl(Number(c.balance_at_start))}` : ''}
                            </p>
                          </div>
                          {c.nps_score != null ? (
                            <span className="flex shrink-0 items-center gap-1 font-mono text-xs text-ink-600">
                              <Star size={12} strokeWidth={1.5} className="fill-current text-clay-400" />
                              {c.nps_score}
                            </span>
                          ) : null}
                          <span className={c.status === 'completed' || c.reservation_status === 'checked_out' ? 'cc-badge-passive' : c.status === 'requested' ? 'cc-badge-attention' : 'cc-badge-meta'}>
                            {c.status === 'completed' || c.reservation_status === 'checked_out'
                              ? tt('upsell.co.done', 'Concluído')
                              : c.status === 'scheduled'
                                ? tt('upsell.co.scheduled', 'Agendado')
                                : c.status === 'requested'
                                  ? tt('upsell.co.requested', 'Na recepção')
                                  : tt('upsell.co.pending', 'Pagamento pendente')}
                          </span>
                        </div>
                        {c.feedback ? <p className="mt-1 line-clamp-2 text-xs italic text-ink-400">“{c.feedback}”</p> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        ) : null}
      </main>

      {/* Detalhe do pedido */}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail?.title}
        footer={
          detail ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {detail.status === 'requested' || detail.status === 'confirmed' ? (
                <button type="button" className="cc-btn-ghost !text-xs" onClick={() => cancelOrder(detail)}>
                  <Ban size={13} strokeWidth={1.5} />
                  {tt('upsell.cancelConfirm', 'Cancelar pedido')}
                </button>
              ) : (
                <span />
              )}
              <OrderActions
                o={detail}
                acting={acting}
                big
                onApprove={() => setStatus(detail, 'confirmed')}
                onDecline={() => {
                  setNote('')
                  setDeclining(detail)
                }}
                onFulfill={() => setStatus(detail, 'fulfilled')}
              />
            </div>
          ) : undefined
        }
      >
        {detail ? (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              <span className={ORDER_TONE[detail.status]}>{tt(`upsell.status.${detail.status}`, ORDER_STATUS_LABEL[detail.status])}</span>
              <span className="cc-badge-meta">{tt(`stay.payment.${detail.payment_status}`, PAYMENT_STATUS_LABEL[detail.payment_status])}</span>
              <span className="cc-badge-meta">{tt(`upsell.cat.${detail.category}`, CATEGORY_LABEL[detail.category])}</span>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <Field label={tt('upsell.d.guest', 'Hóspede')} value={detail.guest_name ?? '—'} />
              <Field
                label={tt('upsell.d.reservation', 'Reserva')}
                value={
                  <Link href={`/manager/reservations/${detail.reservation_id}`} className="inline-flex items-center gap-1 hover:underline">
                    {detail.confirmation_code}
                    <ArrowUpRight size={12} strokeWidth={1.5} />
                  </Link>
                }
              />
              <Field label={tt('upsell.d.stay', 'Estadia')} value={`${fmtDay(detail.check_in_date)} → ${fmtDay(detail.check_out_date)}${detail.room_number ? ` · ${tt('upsell.room', 'qto')} ${detail.room_number}` : ''}`} />
              <Field
                label={tt('upsell.d.amount', 'Valor')}
                value={`${brl(Number(detail.total_amount))}${detail.quantity > 1 || detail.nights > 1 ? ` · ${detail.quantity}× ${brl(Number(detail.unit_price))}${detail.nights > 1 ? ` × ${detail.nights} ${tt('stay.nights', 'noites')}` : ''}` : ''}`}
              />
              {detail.requested_for ? <Field label={tt('upsell.d.when', 'Para quando')} value={fmtDateTime(detail.requested_for)} /> : null}
              <Field label={tt('upsell.d.created', 'Pedido em')} value={fmtDateTime(detail.created_at)} />
              {detail.decided_at ? (
                <Field label={tt('upsell.d.decided', 'Decidido')} value={`${fmtDateTime(detail.decided_at)}${detail.decided_by_name ? ` · ${firstName(detail.decided_by_name)}` : ''}`} />
              ) : null}
              <Field
                label={tt('upsell.d.folio', 'Folio')}
                value={detail.folio_item_id ? tt('upsell.d.posted', 'Lançado') : tt('upsell.d.notPosted', 'Lança ao aprovar')}
              />
            </dl>
            {detail.guest_notes ? (
              <div className="rounded-[14px] bg-bone-100 px-4 py-3">
                <p className="mono-label mb-1">{tt('upsell.d.guestNotes', 'Observação do hóspede')}</p>
                <p className="text-sm text-ink-600">{detail.guest_notes}</p>
              </div>
            ) : null}
            {detail.staff_notes ? (
              <div className="rounded-[14px] border border-bone-200 px-4 py-3">
                <p className="mono-label mb-1">{tt('upsell.d.staffNotes', 'Resposta da equipe')}</p>
                <p className="text-sm text-ink-600">{detail.staff_notes}</p>
              </div>
            ) : null}
            {detail.linked_entity_type ? (
              <p className="flex items-center gap-2 text-xs text-ink-400">
                <CheckCircle2 size={13} strokeWidth={1.5} className="text-sage-500" />
                {detail.linked_entity_type === 'mob_ride_request'
                  ? tt('upsell.d.linkedRide', 'Pedido criado no Mobius Drive.')
                  : detail.linked_entity_type === 'spa_appointment'
                    ? tt('upsell.d.linkedSpa', 'Agendamento criado no spa.')
                    : detail.linked_entity_type}
                <Link
                  href={detail.linked_entity_type === 'mob_ride_request' ? '/manager/mobius' : '/manager/spa'}
                  className="inline-flex items-center gap-0.5 text-ink-500 hover:text-ink-700"
                >
                  {tt('upsell.d.open', 'Abrir')}
                  <ArrowUpRight size={12} strokeWidth={1.5} />
                </Link>
              </p>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* Recusa com resposta */}
      <Modal
        open={!!declining}
        onClose={() => setDeclining(null)}
        size="sm"
        title={tt('upsell.declineTitle', 'Recusar pedido')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setDeclining(null)}>
              {tt('common.cancel', 'Cancelar')}
            </button>
            <button
              type="button"
              className="cc-btn-attention"
              disabled={!note.trim() || !!acting}
              onClick={async () => {
                if (!declining) return
                const ok = await setStatus(declining, 'declined', note.trim())
                if (ok) setDeclining(null)
              }}
            >
              {tt('upsell.decline', 'Recusar')}
            </button>
          </div>
        }
      >
        <label className="cc-label" htmlFor="decline-note">{tt('upsell.declineLabel', 'Resposta ao hóspede')}</label>
        <textarea
          id="decline-note"
          className="input min-h-[90px]"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={tt('upsell.declinePh', 'Ex.: suítes ocupadas nas duas noites. Oferecemos na próxima estadia.')}
        />
        <p className="mono-label mt-2">{tt('upsell.declineHint', 'aparece no portal do hóspede')}</p>
      </Modal>

      <OfferEditor
        open={editor.open}
        initial={editor.draft}
        roomTypes={roomTypes}
        spaTreatments={spa}
        onClose={() => setEditor((e) => ({ ...e, open: false }))}
        onSave={saveOffer}
      />
      <ConfirmHost />
    </>
  )
}

function OrderActions({
  o, acting, big, onApprove, onDecline, onFulfill,
}: { o: UpsellOrderRow; acting: string | null; big?: boolean; onApprove: () => void; onDecline: () => void; onFulfill: () => void }) {
  const { tt } = useTheme()
  const cls = big ? '' : '!py-1.5 !px-3 !text-xs'
  if (o.status === 'requested') {
    return (
      <div className="flex gap-1.5">
        <button type="button" className={cn('cc-btn-secondary', cls)} disabled={acting === `${o.id}:confirmed`} onClick={onApprove}>
          <Check size={13} strokeWidth={1.5} />
          {tt('upsell.approve', 'Aprovar')}
        </button>
        <button type="button" className={cn('cc-btn-ghost', cls)} onClick={onDecline}>
          <X size={13} strokeWidth={1.5} />
          {tt('upsell.decline', 'Recusar')}
        </button>
      </div>
    )
  }
  if (o.status === 'confirmed') {
    return (
      <button type="button" className={cn('cc-btn-secondary', cls)} disabled={acting === `${o.id}:fulfilled`} onClick={onFulfill}>
        <CheckCircle2 size={13} strokeWidth={1.5} />
        {tt('upsell.fulfill', 'Concluir')}
      </button>
    )
  }
  return null
}

function Kpi({
  icon: Icon, label, value, format, meta, attention,
}: { icon: typeof Wallet; label: string; value: number; format?: (n: number) => string; meta: string; attention?: boolean }) {
  return (
    <Reveal>
      <div className="card-luxury h-full p-5">
        <span className="kicker inline-flex items-center gap-1.5">
          <Icon size={13} strokeWidth={1.5} className={attention ? 'text-clay-500' : 'text-sage-500'} />
          {label}
        </span>
        <CountUp value={value} format={format} className="mt-3 block font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
        <p className={cn('mt-2 text-[11.5px]', attention ? 'text-clay-500' : 'text-ink-400')}>{meta}</p>
      </div>
    </Reveal>
  )
}

function MiniStat({ icon: Icon, label, value }: { icon: typeof Wallet; label: string; value: string }) {
  return (
    <div className="card-luxury flex items-center gap-3 p-4">
      <Icon size={16} strokeWidth={1.5} className="shrink-0 text-ink-400" />
      <div className="min-w-0">
        <p className="font-display text-[22px] leading-none tabular-nums text-ink-700">{value}</p>
        <p className="mt-1 truncate text-[11px] text-ink-400">{label}</p>
      </div>
    </div>
  )
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="mono-label">{label}</dt>
      <dd className="mt-0.5 truncate text-ink-700">{value}</dd>
    </div>
  )
}
