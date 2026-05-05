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
  UtensilsCrossed, ChefHat, BarChart2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Tab = 'salao' | 'comandas' | 'cardapio'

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
  return s === 'free' ? 'bg-bone-50 border-bone-200 text-ink-500' :
         s === 'occupied' ? 'bg-sage-50 border-sage-200 text-sage-700' :
         s === 'reserved' ? 'bg-clay-50 border-clay-200 text-clay-700' :
         s === 'dirty' ? 'bg-bone-100 border-bone-300 text-ink-400' :
         'bg-bone-200 border-bone-300 text-ink-300'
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

  // Modal de abrir comanda
  const [openTableModal, setOpenTableModal] = useState<Table | null>(null)
  const [form, setForm] = useState({ guests_count: '2', guest_name: '' })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !outletId) return
    setLoading(true)
    const [dRes, tRes, oRes, mRes, outRes] = await Promise.all([
      supabase.rpc('fb_outlet_dashboard', { p_outlet_id: outletId }),
      supabase.rpc('fb_list_tables', { p_outlet_id: outletId }),
      supabase.rpc('fb_list_open_orders', { p_outlet_id: outletId }),
      supabase.rpc('fb_get_menu', { p_outlet_id: outletId }),
      supabase.rpc('fb_list_outlets'),
    ])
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
    setLoading(false)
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
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={outletName || 'F&B'} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href="/manager/fb"
          className="inline-flex items-center gap-1.5 text-xs text-ink-400 hover:text-ink-700 transition-colors">
          <ArrowLeft size={12} strokeWidth={1.5} /> Outlets
        </Link>

        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
            {outletName}
          </h1>
          {dashboard && (
            <p className="text-sm text-ink-400">
              {dashboard.tables_occupied}/{dashboard.tables_total} mesas · {dashboard.open_orders} comandas abertas ·{' '}
              {fmtBRL(dashboard.revenue_today)} hoje · ticket médio {fmtBRL(dashboard.avg_ticket_today)}
            </p>
          )}
          </div>
          <Link href={`/manager/fb/${outletId}/reports`}
            className="px-3 py-2 text-sm border border-bone-300 text-ink-500 hover:text-ink-700 hover:border-ink-300 rounded-full inline-flex items-center gap-1.5">
            <BarChart2 size={14} strokeWidth={1.5} />Relatórios
          </Link>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : (
          <>
            {/* KPIs */}
            {dashboard && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <KPI icon={<BedDouble size={14} strokeWidth={1.5} />}
                  label="Ocupação" value={`${dashboard.occupancy_pct}%`}
                  tone={dashboard.occupancy_pct >= 70 ? 'success' : dashboard.occupancy_pct >= 40 ? 'attention' : undefined}
                  hint={`${dashboard.tables_occupied}/${dashboard.tables_total} mesas`} />
                <KPI icon={<ClipboardList size={14} strokeWidth={1.5} />}
                  label="Abertas" value={dashboard.open_orders}
                  hint="comandas em curso" />
                <KPI icon={<Wallet size={14} strokeWidth={1.5} />}
                  label="Receita hoje" value={fmtBRL(dashboard.revenue_today)} tone="success"
                  hint={`${dashboard.orders_today} fechadas`} />
                <KPI icon={<Activity size={14} strokeWidth={1.5} />}
                  label="Ticket médio" value={fmtBRL(dashboard.avg_ticket_today)}
                  hint="hoje" />
              </div>
            )}

            {/* Tabs */}
            <div className="flex gap-2 border-b border-bone-200">
              {[
                { id: 'salao' as Tab, label: 'Salão' },
                { id: 'comandas' as Tab, label: `Comandas (${orders.length})` },
                { id: 'cardapio' as Tab, label: 'Cardápio' },
              ].map(b => (
                <button key={b.id} onClick={() => setTab(b.id)}
                  className={cn(
                    'px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors',
                    tab === b.id
                      ? 'border-clay-400 text-ink-700'
                      : 'border-transparent text-ink-400 hover:text-ink-700'
                  )}>
                  {b.label}
                </button>
              ))}
            </div>

            {/* Aba Salão — mapa de mesas */}
            {tab === 'salao' && (
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {tables.map(t => (
                  <div key={t.id} className={cn(
                    'card-luxury p-4 text-left transition-all',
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
                        <div className="font-display text-2xl">{t.number}</div>
                        <div className="text-[10px] uppercase tracking-wider opacity-70">{statusLabel(t.status)}</div>
                      </div>
                      <div className="text-[11px] mb-2 flex items-center gap-1">
                        <Users size={10} strokeWidth={1.5} />{t.capacity} pax
                        {t.location && <span className="opacity-70">· {t.location}</span>}
                      </div>
                      {t.open_order && (
                        <div className="pt-2 border-t border-current/10 text-[11px] space-y-0.5">
                          <div className="font-medium truncate">{t.open_order.guest_name}</div>
                          <div className="opacity-70">
                            {t.open_order.guests_count} pax · {t.open_order.server_name || '—'}
                          </div>
                          <div className="font-display text-base">{fmtBRL(Number(t.open_order.total || 0))}</div>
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
                        className="mt-2 w-full text-[10px] uppercase tracking-wider px-2 py-1 rounded bg-current/10 hover:bg-current/20">
                        Liberar
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Aba Comandas */}
            {tab === 'comandas' && (
              <div className="card-luxury overflow-x-auto">
                {orders.length === 0 ? (
                  <div className="py-10 text-center text-sm text-ink-400">Nenhuma comanda aberta.</div>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="bg-bone-50 border-b border-bone-200">
                      <tr>
                        <th className="text-left px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Comanda</th>
                        <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Mesa</th>
                        <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Hóspede</th>
                        <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Garçom</th>
                        <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Itens</th>
                        <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Aberta há</th>
                        <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Status</th>
                        <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Total</th>
                        <th className="px-3 py-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {orders.map(o => (
                        <tr key={o.id} className="border-b border-bone-100 last:border-0 hover:bg-bone-50">
                          <td className="px-4 py-3 font-mono text-xs text-ink-700">{o.number}</td>
                          <td className="px-3 py-3 text-ink-700">{o.table_number || '—'}</td>
                          <td className="px-3 py-3 text-ink-700">{o.guest_name || '—'}</td>
                          <td className="px-3 py-3 text-ink-500">{o.server_name || '—'}</td>
                          <td className="px-3 py-3 text-center text-ink-500">{o.items_count}</td>
                          <td className="px-3 py-3 text-center text-ink-500 text-xs">
                            {Math.round(o.minutes_open)} min
                          </td>
                          <td className="px-3 py-3 text-center">
                            <OrderStatusPill status={o.status} />
                          </td>
                          <td className="px-3 py-3 text-right font-medium text-ink-700">{fmtBRL(Number(o.total || 0))}</td>
                          <td className="px-3 py-3 text-right">
                            <Link href={`/manager/fb/${outletId}/order/${o.id}`}
                              className="inline-flex items-center gap-1 text-xs text-clay-600 hover:text-clay-700">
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
              <div className="space-y-6">
                {menu.length === 0 ? (
                  <div className="card-luxury p-10 text-center text-sm text-ink-400">Cardápio vazio.</div>
                ) : menu.map(c => (
                  <div key={c.id}>
                    <h2 className="font-display text-base text-ink-700 mb-3">{c.name}</h2>
                    <div className="card-luxury overflow-hidden">
                      <div className="divide-y divide-bone-100">
                        {c.items.map(item => (
                          <div key={item.id} className={cn(
                            'p-4 flex items-start justify-between gap-4',
                            !item.available && 'opacity-50'
                          )}>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-0.5">
                                <span className="font-medium text-ink-700">{item.name}</span>
                                {item.is_signature && (
                                  <Star size={12} strokeWidth={1.5} fill="#CC8B62" className="text-clay-400" />
                                )}
                              </div>
                              {item.description && (
                                <p className="text-xs text-ink-500 mb-1">{item.description}</p>
                              )}
                              <div className="flex items-center gap-3 text-[10px] text-ink-400 uppercase tracking-wider">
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
                            <div className="font-display text-lg text-ink-700 whitespace-nowrap">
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
        <div className="fixed inset-0 z-50 bg-ink-700/30 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setOpenTableModal(null)}>
          <div className="card-luxury p-6 max-w-md w-full" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg text-ink-700">
                Abrir comanda · mesa {openTableModal.number}
              </h3>
              <button onClick={() => setOpenTableModal(null)} className="text-ink-400 hover:text-ink-700">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">
                  Número de pessoas
                </label>
                <input type="number" min="1" max={openTableModal.capacity} value={form.guests_count}
                  onChange={e => setForm({ ...form, guests_count: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                <div className="text-[10px] text-ink-400 mt-0.5">capacidade da mesa: {openTableModal.capacity}</div>
              </div>
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">
                  Hóspede / quarto
                </label>
                <input type="text" value={form.guest_name}
                  onChange={e => setForm({ ...form, guest_name: e.target.value })}
                  placeholder="Nome ou nº do quarto"
                  className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setOpenTableModal(null)}
                  className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
                  Cancelar
                </button>
                <button onClick={handleOpenOrder} disabled={busy}
                  className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50">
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
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode; label: string; value: number | string; hint?: string;
  tone?: 'success' | 'attention' | 'alert'
}) {
  const cls = tone === 'success' ? 'text-sage-700' :
              tone === 'attention' ? 'text-clay-500' :
              tone === 'alert' ? 'text-clay-700' : 'text-ink-700'
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-400">
        {icon}<span>{label}</span>
      </div>
      <div className={cn('font-display text-3xl mt-1', cls)}>{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
    </div>
  )
}

function OrderStatusPill({ status }: { status: string }) {
  const cls =
    status === 'open'              ? 'bg-bone-100 text-ink-500' :
    status === 'sent_to_kitchen'   ? 'bg-clay-50 text-clay-700' :
    status === 'partially_served'  ? 'bg-clay-50 text-clay-600' :
    status === 'served'            ? 'bg-sage-50 text-sage-700' :
    status === 'closed'            ? 'bg-bone-50 text-ink-400' :
    'bg-bone-100 text-ink-400'
  const label =
    status === 'open' ? 'Aberta' :
    status === 'sent_to_kitchen' ? 'Cozinha' :
    status === 'partially_served' ? 'Parcial' :
    status === 'served' ? 'Servida' :
    status === 'closed' ? 'Fechada' : 'Cancelada'
  return <span className={cn('inline-block text-[10px] px-2 py-0.5 rounded-full', cls)}>{label}</span>
}
