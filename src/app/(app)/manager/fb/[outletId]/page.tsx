'use client'

/**
 * Outlet detail — abas Salão / Comandas / Cardápio + KPIs.
 *
 * Sprint 28: POS F&B parte 1.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, ChevronRight, Clock, Users, Wallet, Activity,
  ClipboardList, BedDouble, Plus, X, AlertCircle, Star, Wine,
  UtensilsCrossed, ChefHat, BarChart2, MonitorPlay, Printer, CheckCircle2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { motion, useReducedMotion } from 'framer-motion'
import { useFx } from '@/components/fx/FxProvider'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Tab = 'salao' | 'comandas' | 'cardapio'

/** Ticket pronto no KDS (subset de fb_kds_board). */
type ReadyTicket = {
  key: string
  order_id: string
  number: string
  table_number: string | null
  room_numbers: string[] | null
  state: string
  items: Array<{ id: string; item_name: string; quantity: number; state: string }>
}

type Dashboard = {
  ok: boolean
  revenue_today: number
  orders_today: number
  avg_ticket_today: number
  open_orders: number
  tables_total: number
  tables_occupied: number
  occupancy_pct: number
  top_items_7d: Array<{ name: string; qty: number; revenue: number }>
}

type Table = {
  id: string
  number: string
  capacity: number
  location: string | null
  status: 'free' | 'occupied' | 'reserved' | 'dirty' | 'out_of_service'
  open_order: {
    id: string
    number: string
    guests_count: number
    opened_at: string
    total: number
    guest_name: string | null
    server_name: string | null
  } | null
}

type OpenOrder = {
  id: string
  number: string
  status: string
  guests_count: number
  guest_name: string | null
  subtotal: number
  total: number
  opened_at: string
  minutes_open: number
  table_number: string | null
  server_name: string | null
  items_count: number
}

type MenuItem = {
  id: string
  name: string
  description: string | null
  price: number
  station: string
  prep_minutes: number
  allergens: string[]
  is_signature: boolean
  available: boolean
  photo_url: string | null
}

type MenuCategory = {
  id: string
  name: string
  kind: string
  sort_order: number
  items: MenuItem[]
}

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

function statusLabel(s: Table['status']) {
  return s === 'free' ? 'Livre' :
         s === 'occupied' ? 'Ocupada' :
         s === 'reserved' ? 'Reservada' :
         s === 'dirty' ? 'Limpando' : 'Fora'
}

function statusClass(s: Table['status']) {
  return s === 'free' ? 'text-ink-500' :
         s === 'occupied' ? '!bg-sage-500/10 !border-sage-300/60 text-sage-700' :
         s === 'reserved' ? '!bg-clay-400/10 !border-clay-300/60 text-clay-600' :
         s === 'dirty' ? '!bg-ink-300/10 !border-dashed text-ink-400' :
         '!border-dashed text-ink-300 opacity-60'
}

function statusDot(s: Table['status']) {
  return s === 'free' ? 'bg-bone-400' :
         s === 'occupied' ? 'status-dot-green' :
         s === 'reserved' ? 'bg-clay-400' :
         s === 'dirty' ? 'status-dot-yellow' : 'bg-ink-300'
}

export default function OutletDetailPage() {
  const params = useParams<{ outletId: string }>()
  const router = useRouter()
  const outletId = params?.outletId
  const { currentUser, loading: authLoading } = useAuth()

  const [tab, setTab] = useState<Tab>('salao')
  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [tables, setTables] = useState<Table[]>([])
  const [orders, setOrders] = useState<OpenOrder[]>([])
  const [menu, setMenu] = useState<MenuCategory[]>([])
  const [outletName, setOutletName] = useState<string>('')
  const [readyTickets, setReadyTickets] = useState<ReadyTicket[]>([])

  // Modal de abrir comanda
  const [openTableModal, setOpenTableModal] = useState<Table | null>(null)
  const [form, setForm] = useState({ guests_count: '2', guest_name: '' })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !outletId) return
    setLoading(true)
    try {
      const [dRes, tRes, oRes, mRes, outRes, kRes] = await Promise.all([
        supabase.rpc('fb_outlet_dashboard', { p_outlet_id: outletId }),
        supabase.rpc('fb_list_tables', { p_outlet_id: outletId }),
        supabase.rpc('fb_list_open_orders', { p_outlet_id: outletId }),
        supabase.rpc('fb_get_menu', { p_outlet_id: outletId }),
        supabase.rpc('fb_list_outlets'),
        supabase.rpc('fb_kds_board', { p_outlet_id: outletId, p_stations: null, p_recent_minutes: 0 }),
      ])
      if (!kRes.error && kRes.data) {
        const r = kRes.data as { ok: boolean; tickets?: ReadyTicket[] }
        setReadyTickets((r?.tickets ?? []).filter(t => t.items.some(i => i.state === 'ready')))
      }
      if (!dRes.error && dRes.data) setDashboard(dRes.data as Dashboard)
      if (!tRes.error && tRes.data) {
        const r = tRes.data as { ok: boolean; tables: Table[] }
        setTables(r?.tables ?? [])
      }
      if (!oRes.error && oRes.data) {
        const r = oRes.data as { ok: boolean; orders: OpenOrder[] }
        setOrders(r?.orders ?? [])
      }
      if (!mRes.error && mRes.data) {
        const r = mRes.data as { ok: boolean; menu: MenuCategory[] }
        setMenu(r?.menu ?? [])
      }
      if (!outRes.error && outRes.data) {
        const r = outRes.data as { ok: boolean; outlets: Array<{ id: string; name: string }> }
        setOutletName(r?.outlets?.find(o => o.id === outletId)?.name ?? '')
      }
    } finally {
      setLoading(false)
    }
  }, [authLoading, currentUser, outletId])

  usePageBootstrap(load, setLoading)

  async function handleOpenOrder() {
    if (!openTableModal) return
    if (!form.guest_name.trim()) {
      toast.error('Informe o nome ou o quarto do hóspede')
      return
    }
    setBusy(true)
    const { data, error } = await supabase.rpc('fb_open_order', {
      p_table_id: openTableModal.id,
      p_guests_count: parseInt(form.guests_count) || 1,
      p_guest_name: form.guest_name.trim(),
    })
    setBusy(false)
    if (error) {
      toast.error(error.message)
      return
    }
    const r = data as { ok: boolean; error?: string; order_id?: string }
    if (!r.ok) {
      toast.error(r.error || 'Não foi possível abrir comanda')
      return
    }
    toast.success(`Comanda aberta · mesa ${openTableModal.number}`)
    setOpenTableModal(null)
    setForm({ guests_count: '2', guest_name: '' })
    if (r.order_id) router.push(`/manager/fb/${outletId}/order/${r.order_id}`)
    else load()
  }

  return (
    <div className="page-enter">
      <Header title={outletName || 'F&B'} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href="/manager/fb"
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-3">
          <ArrowLeft size={13} strokeWidth={1.5} /> Pontos de venda
        </Link>

        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <p className="kicker">Restaurante & Bar · ponto de venda</p>
            <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px] mt-2">
              {outletName || <span className="inline-block h-10 w-64 rounded-full skeleton-shimmer align-middle" />}
            </h1>
            {dashboard && (
              <p className="text-sm text-ink-400 mt-2">
                <span className="font-mono tabular-nums">{dashboard.tables_occupied}/{dashboard.tables_total}</span> mesas
                {' · '}<span className="font-mono tabular-nums">{dashboard.open_orders}</span> comandas abertas
                {' · '}<span className="font-mono tabular-nums">{fmtBRL(dashboard.revenue_today)}</span> hoje
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href={`/staff/kds/${outletId}`} className="cc-btn-secondary">
              <MonitorPlay size={14} strokeWidth={1.5} />KDS
            </Link>
            <Link href={`/manager/fb/${outletId}/printing`} className="cc-btn-secondary">
              <Printer size={14} strokeWidth={1.5} />Impressão
            </Link>
            <Link href={`/manager/fb/${outletId}/reports`} className="cc-btn-secondary">
              <BarChart2 size={14} strokeWidth={1.5} />Relatórios
            </Link>
          </div>
        </Reveal>

        {/* Pronto para servir (KDS) */}
        {readyTickets.length > 0 && (
          <div className="card-luxury p-4 flex items-center gap-3 flex-wrap" aria-live="polite">
            <span className="kicker inline-flex items-center gap-1.5 text-sage-700">
              <CheckCircle2 size={13} strokeWidth={1.5} />Pronto para servir
            </span>
            {readyTickets.map(t => {
              const n = t.items.filter(i => i.state === 'ready').reduce((a, i) => a + i.quantity, 0)
              return (
                <Link key={t.key} href={`/manager/fb/${outletId}/order/${t.order_id}`}
                  className="rounded-full border border-sage-300 bg-sage-100 text-sage-700 px-3 py-1.5 text-[13px] inline-flex items-center gap-2 tap-press">
                  <span className="font-medium">{t.table_number ? `Mesa ${t.table_number}` : t.room_numbers?.length ? `Qto ${t.room_numbers.join(', ')}` : t.number}</span>
                  <span className="font-mono text-[11px] tabular-nums">{n} {n === 1 ? 'item' : 'itens'}</span>
                </Link>
              )
            })}
          </div>
        )}

        {loading ? (
          <div className="space-y-4" aria-busy="true">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map(i => <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />)}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {Array.from({ length: 12 }).map((_, i) => <div key={i} className="h-28 rounded-[20px] skeleton-shimmer" />)}
            </div>
            <p className="mono-label text-center">Carregando…</p>
          </div>
        ) : (
          <>
            {/* KPIs */}
            {dashboard && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <KPI icon={<BedDouble size={14} strokeWidth={1.5} />}
                  label="Ocupação" value={Number(dashboard.occupancy_pct) || 0} format={(n) => `${Math.round(n)}%`}
                  tone={dashboard.occupancy_pct >= 70 ? 'success' : dashboard.occupancy_pct >= 40 ? 'attention' : undefined}
                  hint={`${dashboard.tables_occupied}/${dashboard.tables_total} mesas`} />
                <KPI icon={<ClipboardList size={14} strokeWidth={1.5} />}
                  label="Abertas" value={dashboard.open_orders}
                  hint="comandas em curso" />
                <KPI icon={<Wallet size={14} strokeWidth={1.5} />}
                  label="Receita hoje" value={Number(dashboard.revenue_today) || 0} format={fmtBRL} tone="success"
                  hint={`${dashboard.orders_today} fechadas`} />
                <KPI icon={<Activity size={14} strokeWidth={1.5} />}
                  label="Ticket médio" value={Number(dashboard.avg_ticket_today) || 0} format={fmtBRL}
                  hint="hoje" />
              </div>
            )}

            {/* Tabs */}
            <div className="glass-subtle !rounded-full p-1 inline-flex gap-1 max-w-full overflow-x-auto" role="tablist">
              {[
                { id: 'salao' as Tab, label: 'Salão', icon: <UtensilsCrossed size={14} strokeWidth={1.5} />, count: tables.length },
                { id: 'comandas' as Tab, label: 'Comandas', icon: <ClipboardList size={14} strokeWidth={1.5} />, count: orders.length },
                { id: 'cardapio' as Tab, label: 'Cardápio', icon: <ChefHat size={14} strokeWidth={1.5} />, count: menu.reduce((n, c) => n + c.items.length, 0) },
              ].map(b => {
                const active = tab === b.id
                return (
                  <button key={b.id} onClick={() => setTab(b.id)} role="tab" aria-selected={active}
                    className={cn(
                      'relative px-4 py-2 text-sm rounded-full whitespace-nowrap transition-colors duration-mh-fast ease-mh',
                      active ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-ink-700'
                    )}>
                    {active && (
                      <ActivePill layoutId="fb-outlet-tab" className="mh-nav-pill" />
                    )}
                    <span className="relative inline-flex items-center gap-1.5">
                      {b.icon}{b.label}
                      <span className="font-mono text-[10px] tabular-nums text-ink-400">{b.count}</span>
                    </span>
                  </button>
                )
              })}
            </div>

            {/* Aba Salão — mapa de mesas */}
            {tab === 'salao' && (tables.length === 0 ? (
              <div className="card-luxury">
                <EmptyState icon={<UtensilsCrossed size={28} strokeWidth={1.5} />} title="Nenhuma mesa cadastrada." />
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 animate-fade-in">
                {tables.map(t => (
                  <div key={t.id} className={cn(
                    'card-luxury p-4 text-left',
                    (t.status === 'free' || t.open_order) && 'cursor-pointer',
                    statusClass(t.status),
                  )}>
                    <button onClick={() => {
                      if (t.open_order) {
                        router.push(`/manager/fb/${outletId}/order/${t.open_order.id}`)
                      } else if (t.status === 'free') {
                        setOpenTableModal(t)
                      }
                    }}
                      disabled={t.status === 'out_of_service'}
                      className={cn(
                        'w-full text-left',
                        (t.status !== 'free' && !t.open_order) && 'cursor-default'
                      )}>
                      <div className="flex items-baseline justify-between mb-2">
                        <div className="font-display text-[28px] leading-none tabular-nums">{t.number}</div>
                        <div className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] opacity-80">
                          <span className={cn('h-1.5 w-1.5 rounded-full', statusDot(t.status))} />
                          {statusLabel(t.status)}
                        </div>
                      </div>
                      <div className="font-mono text-[11px] mb-2 flex items-center gap-1 opacity-80">
                        <Users size={10} strokeWidth={1.5} />{t.capacity} pax
                        {t.location && <span className="opacity-70">· {t.location}</span>}
                      </div>
                      {t.open_order && (
                        <div className="pt-2 border-t border-sage-300/40 text-[11px] space-y-0.5">
                          <div className="font-medium truncate text-ink-700">{t.open_order.guest_name}</div>
                          <div className="opacity-70">
                            {t.open_order.guests_count} pax · {t.open_order.server_name || '—'}
                          </div>
                          <div className="font-mono text-[13px] font-medium tabular-nums text-ink-700">{fmtBRL(Number(t.open_order.total || 0))}</div>
                        </div>
                      )}
                    </button>
                    {t.status === 'dirty' && (
                      <button onClick={async () => {
                        const { data, error } = await supabase.rpc('fb_mark_table_clean', { p_table_id: t.id })
                        if (error) { toast.error(error.message); return }
                        const r = data as { ok: boolean }
                        if (r.ok) { toast.success(`Mesa ${t.number} liberada`); load() }
                      }}
                        className="mt-3 w-full font-mono text-[10px] uppercase tracking-[0.08em] px-2 py-1.5 rounded-full border border-cc-border text-ink-500 hover:text-ink-700 hover:bg-sage-500/10 tap-press transition-colors duration-mh-fast ease-mh">
                        Liberar
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}

            {/* Aba Comandas */}
            {tab === 'comandas' && (
              <div className="card-luxury overflow-x-auto animate-fade-in">
                {orders.length === 0 ? (
                  <EmptyState icon={<ClipboardList size={28} strokeWidth={1.5} />} title="Nenhuma comanda aberta." meta="o salão está tranquilo" className="py-12" />
                ) : (
                  <table className="w-full text-sm">
                    <thead className="border-b border-cc-border">
                      <tr>
                        <th className="text-left px-4 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Comanda</th>
                        <th className="text-left px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Mesa</th>
                        <th className="text-left px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Hóspede</th>
                        <th className="text-left px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Garçom</th>
                        <th className="text-center px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Itens</th>
                        <th className="text-center px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Aberta há</th>
                        <th className="text-center px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Status</th>
                        <th className="text-right px-3 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400 whitespace-nowrap">Total</th>
                        <th className="px-3 py-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {orders.map(o => (
                        <tr key={o.id} className={cn('border-b border-cc-border last:border-0', o.minutes_open > 90 && 'bg-status-attention-soft')}>
                          <td className="px-4 py-3 font-mono text-xs text-ink-700">{o.number}</td>
                          <td className="px-3 py-3 text-ink-700">{o.table_number || '—'}</td>
                          <td className="px-3 py-3 text-ink-700">{o.guest_name || '—'}</td>
                          <td className="px-3 py-3 text-ink-500">{o.server_name || '—'}</td>
                          <td className="px-3 py-3 text-center font-mono text-[12px] text-ink-500 tabular-nums">{o.items_count}</td>
                          <td className={cn('px-3 py-3 text-center font-mono text-[12px] tabular-nums', o.minutes_open > 90 ? 'text-status-attention-text' : 'text-ink-500')}>
                            {Math.round(o.minutes_open)} min
                          </td>
                          <td className="px-3 py-3 text-center">
                            <OrderStatusPill status={o.status} />
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums font-medium text-ink-700 whitespace-nowrap">{fmtBRL(Number(o.total || 0))}</td>
                          <td className="px-3 py-3 text-right">
                            <Link href={`/manager/fb/${outletId}/order/${o.id}`}
                              className="cc-btn-ghost !px-2.5 !py-1 !text-xs">
                              Abrir <ChevronRight size={12} strokeWidth={1.5} />
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {/* Aba Cardápio */}
            {tab === 'cardapio' && (
              <div className="space-y-6 animate-fade-in">
                {menu.length === 0 ? (
                  <div className="card-luxury">
                    <EmptyState icon={<ChefHat size={28} strokeWidth={1.5} />} title="Cardápio vazio." />
                  </div>
                ) : menu.map(c => (
                  <div key={c.id}>
                    <div className="flex items-baseline justify-between mb-3">
                      <h2 className="font-display text-xl text-ink-700">{c.name}</h2>
                      <span className="mono-label">{c.items.length} itens</span>
                    </div>
                    <div className="card-luxury overflow-hidden">
                      <div className="divide-y divide-cc-border">
                        {c.items.map(item => (
                          <div key={item.id} className={cn(
                            'p-4 flex items-start justify-between gap-4',
                            !item.available && 'opacity-50'
                          )}>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-0.5">
                                <span className="font-medium text-ink-700">{item.name}</span>
                                {item.is_signature && (
                                  <Star size={12} strokeWidth={1.5} fill="currentColor" className="text-clay-400" />
                                )}
                              </div>
                              {item.description && (
                                <p className="text-xs text-ink-500 mb-1">{item.description}</p>
                              )}
                              <div className="flex items-center gap-3 font-mono text-[10px] text-ink-400 uppercase tracking-[0.08em] flex-wrap">
                                <span className="inline-flex items-center gap-1">
                                  <ChefHat size={10} strokeWidth={1.5} />
                                  {item.station === 'bar' ? 'Bar' :
                                   item.station === 'kitchen' ? 'Cozinha' :
                                   item.station === 'cold_kitchen' ? 'Garde' :
                                   item.station === 'pastry' ? 'Confeitaria' :
                                   item.station === 'wine_cellar' ? 'Adega' : item.station}
                                </span>
                                <span>{item.prep_minutes}min</span>
                                {item.allergens.length > 0 && (
                                  <span className="inline-flex items-center gap-1 text-clay-500">
                                    <AlertCircle size={10} strokeWidth={1.5} />
                                    {item.allergens.join(', ')}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="font-mono text-[14px] font-medium tabular-nums text-ink-700 whitespace-nowrap">
                              {fmtBRL(Number(item.price))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Modal abrir comanda */}
      {openTableModal && (
        <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4"
          onClick={() => setOpenTableModal(null)} role="dialog" aria-modal="true" aria-labelledby="open-order-title">
          <div className="glass-strong liquid-edge rounded-t-[28px] md:rounded-[28px] p-6 max-w-md w-full animate-scale-in" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-5">
              <div>
                <p className="kicker">Mesa {openTableModal.number}</p>
                <h3 id="open-order-title" className="font-display text-[26px] leading-tight text-ink-700 mt-1">
                  Abrir comanda
                </h3>
              </div>
              <button onClick={() => setOpenTableModal(null)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="cc-label" htmlFor="fb-guests">
                  Número de pessoas
                </label>
                <input id="fb-guests" type="number" min="1" max={openTableModal.capacity} value={form.guests_count}
                  onChange={e => setForm({ ...form, guests_count: e.target.value })}
                  className="input !py-2.5 !text-sm font-mono tabular-nums" />
                <div className="mono-label mt-1.5">capacidade · {openTableModal.capacity}</div>
              </div>
              <div>
                <label className="cc-label" htmlFor="fb-guest-name">
                  Hóspede / quarto
                </label>
                <input id="fb-guest-name" type="text" value={form.guest_name}
                  onChange={e => setForm({ ...form, guest_name: e.target.value })}
                  placeholder="Nome ou nº do quarto"
                  className="input !py-2.5 !text-sm" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setOpenTableModal(null)}
                  className="cc-btn-ghost">
                  Cancelar
                </button>
                <button onClick={handleOpenOrder} disabled={busy}
                  className="cc-btn-primary">
                  {busy ? 'Abrindo…' : 'Abrir comanda'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function KPI({
  icon, label, value, format, hint, tone,
}: {
  icon: React.ReactNode; label: string; value: number; format?: (n: number) => string; hint?: string;
  tone?: 'success' | 'attention' | 'alert'
}) {
  const cls = tone === 'success' ? 'text-sage-700' :
              tone === 'attention' ? 'text-clay-500' :
              tone === 'alert' ? 'text-status-alert-text' : 'text-ink-700'
  return (
    <div className="card-luxury p-4 md:p-5">
      <div className="flex items-center gap-1.5 kicker !text-[10px]">
        <span className="text-ink-400">{icon}</span><span>{label}</span>
      </div>
      <CountUp value={value} format={format} className={cn('block font-display text-[28px] md:text-[32px] leading-none mt-2.5 tabular-nums tracking-[-0.015em]', cls)} />
      {hint && <div className="font-mono text-[11px] text-ink-400 mt-2">{hint}</div>}
    </div>
  )
}

function OrderStatusPill({ status }: { status: string }) {
  const cls =
    status === 'open'              ? 'bg-bone-100 text-ink-500 border-cc-border' :
    status === 'sent_to_kitchen'   ? 'bg-clay-50 text-clay-600 border-clay-200' :
    status === 'partially_served'  ? 'bg-clay-50 text-clay-600 border-clay-200' :
    status === 'served'            ? 'bg-sage-50 text-sage-700 border-sage-200' :
    status === 'closed'            ? 'bg-bone-100 text-ink-400 border-cc-border' :
    'bg-bone-100 text-ink-400 border-cc-border'
  const label =
    status === 'open' ? 'Aberta' :
    status === 'sent_to_kitchen' ? 'Cozinha' :
    status === 'partially_served' ? 'Parcial' :
    status === 'served' ? 'Servida' :
    status === 'closed' ? 'Fechada' : 'Cancelada'
  return <span className={cn('inline-block text-[10.5px] px-2 py-0.5 rounded-full border whitespace-nowrap', cls)}>{label}</span>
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
