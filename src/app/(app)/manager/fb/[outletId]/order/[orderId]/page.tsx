'use client'

/**
 * Order detail — adicionar itens, cancelar, mandar pra cozinha.
 *
 * Sprint 28: POS F&B parte 1 — fechamento e lançamento no folio fica para Sprint 29.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Plus, X, Send, Trash2, Star, AlertCircle,
  Search, ChefHat, CheckCircle2, Clock, Wallet,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

type OrderItem = {
  id: string
  item_name: string
  unit_price: number
  quantity: number
  line_total: number
  station: string
  status: 'pending' | 'preparing' | 'ready' | 'served' | 'cancelled'
  special_request: string | null
  added_at: string
  served_at: string | null
}

type Order = {
  id: string
  number: string
  status: string
  guests_count: number
  guest_name: string | null
  reservation_id: string | null
  subtotal: number
  service_charge: number
  discount: number
  total: number
  opened_at: string
  sent_at: string | null
  closed_at: string | null
  notes: string | null
  payment_method: string | null
  table: { id: string; number: string; location: string | null }
  outlet: { id: string; name: string; service_charge_pct: number }
  server: { id: string; name: string }
  items: OrderItem[]
}

type MenuItem = {
  id: string; name: string; description: string | null; price: number;
  station: string; allergens: string[]; is_signature: boolean; available: boolean;
}

type MenuCategory = {
  id: string; name: string; kind: string; sort_order: number; items: MenuItem[]
}

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function stationLabel(s: string) {
  return s === 'bar' ? 'Bar' :
         s === 'kitchen' ? 'Cozinha' :
         s === 'cold_kitchen' ? 'Garde' :
         s === 'pastry' ? 'Confeitaria' :
         s === 'wine_cellar' ? 'Adega' : s
}

export default function OrderDetailPage() {
  const params = useParams<{ outletId: string; orderId: string }>()
  const router = useRouter()
  const outletId = params?.outletId
  const orderId = params?.orderId
  const { currentUser, loading: authLoading } = useAuth()

  const [loading, setLoading] = useState(true)
  const [order, setOrder] = useState<Order | null>(null)
  const [menu, setMenu] = useState<MenuCategory[]>([])
  const [showAddPanel, setShowAddPanel] = useState(false)
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [specialReq, setSpecialReq] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !orderId) return
    setLoading(true)
    const [oRes, mRes] = await Promise.all([
      supabase.rpc('fb_get_order', { p_order_id: orderId }),
      supabase.rpc('fb_get_menu', { p_outlet_id: outletId }),
    ])
    if (!oRes.error && oRes.data) {
      const r = oRes.data as { ok: boolean; order?: Order; error?: string }
      if (!r.ok) {
        toast.error(r.error || 'Comanda não encontrada')
        router.push(`/manager/fb/${outletId}`)
        return
      }
      setOrder(r.order ?? null)
    }
    if (!mRes.error && mRes.data) {
      const r = mRes.data as { ok: boolean; menu: MenuCategory[] }
      setMenu(r?.menu ?? [])
    }
    setLoading(false)
  }, [authLoading, currentUser, orderId, outletId, router])

  useEffect(() => { load() }, [load])

  const filteredMenu = useMemo(() => {
    if (!search.trim()) return menu
    const q = search.toLowerCase()
    return menu
      .map(c => ({
        ...c,
        items: c.items.filter(i =>
          i.name.toLowerCase().includes(q) ||
          (i.description?.toLowerCase().includes(q) ?? false)),
      }))
      .filter(c => c.items.length > 0)
  }, [menu, search])

  async function handleAddItem(menuItemId: string) {
    if (!order) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fb_add_item', {
      p_order_id: order.id,
      p_menu_item_id: menuItemId,
      p_quantity: 1,
      p_special_request: specialReq[menuItemId]?.trim() || null,
    })
    setBusy(false)
    if (error) {
      toast.error(error.message)
      return
    }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) {
      toast.error(r.error || 'Erro')
      return
    }
    toast.success('Item adicionado')
    setSpecialReq({ ...specialReq, [menuItemId]: '' })
    load()
  }

  async function handleRemoveItem(itemId: string) {
    if (!confirm('Cancelar este item?')) return
    const { data, error } = await supabase.rpc('fb_remove_item', {
      p_order_item_id: itemId, p_reason: 'cancelado pelo garçom',
    })
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
    toast.success('Item cancelado')
    load()
  }

  async function handleSendKitchen() {
    if (!order) return
    setBusy(true)
    const { error } = await supabase.rpc('fb_send_to_kitchen', { p_order_id: order.id })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Pedido enviado para a cozinha')
    load()
  }

  async function handleMarkStatus(itemId: string, status: 'preparing' | 'ready' | 'served') {
    const { data, error } = await supabase.rpc('fb_mark_item_status', {
      p_order_item_id: itemId, p_status: status,
    })
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
    load()
  }

  if (loading || !order) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title="Comanda" />
        <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10">
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        </div>
      </div>
    )
  }

  const hasPending = order.items.some(i => i.status === 'pending')
  const activeItems = order.items.filter(i => i.status !== 'cancelled')

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={`Comanda ${order.number}`} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href={`/manager/fb/${outletId}`}
          className="inline-flex items-center gap-1.5 text-xs text-ink-400 hover:text-ink-700 transition-colors">
          <ArrowLeft size={12} strokeWidth={1.5} /> {order.outlet.name}
        </Link>

        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Comanda {order.number}
            </h1>
            <p className="text-sm text-ink-400">
              Mesa {order.table.number} {order.table.location && <>· {order.table.location}</>} ·{' '}
              {order.guests_count} pax · {order.guest_name || '—'} · garçom {order.server?.name || '—'}
            </p>
          </div>
          <div className="flex gap-2">
            {hasPending && (
              <button onClick={handleSendKitchen} disabled={busy}
                className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full inline-flex items-center gap-1.5 disabled:opacity-50">
                <Send size={14} strokeWidth={1.5} />
                Enviar à cozinha
              </button>
            )}
            <button onClick={() => setShowAddPanel(!showAddPanel)}
              className="px-4 py-2 text-sm bg-sage-500 hover:bg-sage-600 text-white rounded-full inline-flex items-center gap-1.5">
              <Plus size={14} strokeWidth={1.5} />
              {showAddPanel ? 'Fechar' : 'Adicionar item'}
            </button>
          </div>
        </div>

        {/* Painel adicionar item */}
        {showAddPanel && (
          <div className="card-luxury p-5">
            <div className="flex items-center gap-2 mb-4">
              <Search size={16} strokeWidth={1.5} className="text-ink-400" />
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Buscar no cardápio…"
                className="flex-1 bg-transparent border-b border-bone-200 focus:border-clay-400 outline-none py-1 text-sm" />
            </div>
            <div className="space-y-4 max-h-[500px] overflow-y-auto">
              {filteredMenu.map(c => (
                <div key={c.id}>
                  <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-2">{c.name}</div>
                  <div className="space-y-1">
                    {c.items.map(item => (
                      <div key={item.id} className={cn(
                        'flex items-center justify-between gap-3 py-2 px-3 rounded-lg hover:bg-bone-50',
                        !item.available && 'opacity-50'
                      )}>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-sm text-ink-700">{item.name}</span>
                            {item.is_signature && <Star size={11} strokeWidth={1.5} fill="#CC8B62" className="text-clay-400" />}
                            <span className="text-xs text-ink-400 ml-1">· {fmtBRL(item.price)}</span>
                          </div>
                          {item.allergens.length > 0 && (
                            <div className="text-[10px] text-clay-500 inline-flex items-center gap-1 mt-0.5">
                              <AlertCircle size={10} strokeWidth={1.5} />
                              {item.allergens.join(', ')}
                            </div>
                          )}
                        </div>
                        <input type="text" placeholder="obs (opc)"
                          value={specialReq[item.id] || ''}
                          onChange={e => setSpecialReq({ ...specialReq, [item.id]: e.target.value })}
                          className="text-xs px-2 py-1 rounded bg-bone-50 border border-bone-200 w-32" />
                        <button onClick={() => handleAddItem(item.id)} disabled={!item.available || busy}
                          className="px-3 py-1 text-xs bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50 inline-flex items-center gap-1">
                          <Plus size={12} strokeWidth={1.5} />Adicionar
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {filteredMenu.length === 0 && (
                <div className="py-6 text-center text-xs text-ink-400">Nada encontrado.</div>
              )}
            </div>
          </div>
        )}

        {/* Itens da comanda */}
        <div>
          <h2 className="font-display text-base text-ink-700 mb-3">Itens da comanda</h2>
          <div className="card-luxury overflow-hidden">
            {activeItems.length === 0 && order.items.length === 0 ? (
              <div className="py-10 text-center text-sm text-ink-400">
                Comanda vazia. Adicione itens acima.
              </div>
            ) : (
              <div className="divide-y divide-bone-100">
                {order.items.map(it => (
                  <div key={it.id} className={cn(
                    'p-4 flex items-center justify-between gap-3',
                    it.status === 'cancelled' && 'opacity-40 line-through'
                  )}>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-ink-700">{it.quantity}× {it.item_name}</span>
                        <ItemStatusPill status={it.status} />
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-ink-400 uppercase tracking-wider mt-0.5">
                        <span className="inline-flex items-center gap-1">
                          <ChefHat size={10} strokeWidth={1.5} />{stationLabel(it.station)}
                        </span>
                        {it.special_request && (
                          <span className="text-clay-600 normal-case tracking-normal">"{it.special_request}"</span>
                        )}
                      </div>
                    </div>
                    <div className="font-display text-base text-ink-700 whitespace-nowrap">
                      {fmtBRL(Number(it.line_total))}
                    </div>
                    <div className="flex gap-1">
                      {it.status === 'preparing' && (
                        <button onClick={() => handleMarkStatus(it.id, 'ready')}
                          className="text-[11px] px-2 py-1 rounded bg-clay-50 text-clay-700 hover:bg-clay-100 inline-flex items-center gap-1">
                          <Clock size={11} strokeWidth={1.5} />Pronto
                        </button>
                      )}
                      {(it.status === 'ready' || it.status === 'preparing') && (
                        <button onClick={() => handleMarkStatus(it.id, 'served')}
                          className="text-[11px] px-2 py-1 rounded bg-sage-50 text-sage-700 hover:bg-sage-100 inline-flex items-center gap-1">
                          <CheckCircle2 size={11} strokeWidth={1.5} />Servir
                        </button>
                      )}
                      {it.status !== 'served' && it.status !== 'cancelled' && (
                        <button onClick={() => handleRemoveItem(it.id)}
                          className="text-[11px] px-2 py-1 rounded text-ink-400 hover:text-clay-700 hover:bg-bone-50">
                          <X size={11} strokeWidth={1.5} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Totais */}
        <div className="card-luxury p-5 max-w-md ml-auto">
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between text-ink-500">
              <span>Subtotal</span>
              <span>{fmtBRL(Number(order.subtotal))}</span>
            </div>
            <div className="flex justify-between text-ink-500">
              <span>Gorjeta {order.outlet.service_charge_pct}%</span>
              <span>{fmtBRL(Number(order.service_charge))}</span>
            </div>
            {Number(order.discount) > 0 && (
              <div className="flex justify-between text-clay-600">
                <span>Desconto</span>
                <span>−{fmtBRL(Number(order.discount))}</span>
              </div>
            )}
            <div className="flex justify-between pt-2 border-t border-bone-200 font-display text-2xl text-ink-700">
              <span>Total</span>
              <span>{fmtBRL(Number(order.total))}</span>
            </div>
          </div>
          <div className="mt-4 pt-4 border-t border-bone-200 text-[11px] text-ink-400">
            <div className="flex items-center gap-1.5">
              <Wallet size={11} strokeWidth={1.5} />
              <span>Fechamento + lançamento no folio · próxima sprint (29)</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function ItemStatusPill({ status }: { status: OrderItem['status'] }) {
  const cls =
    status === 'pending'    ? 'bg-bone-100 text-ink-500' :
    status === 'preparing'  ? 'bg-clay-50 text-clay-700' :
    status === 'ready'      ? 'bg-clay-100 text-clay-700' :
    status === 'served'     ? 'bg-sage-50 text-sage-700' :
                              'bg-bone-100 text-ink-400'
  const label =
    status === 'pending' ? 'Aguardando' :
    status === 'preparing' ? 'Preparando' :
    status === 'ready' ? 'Pronto' :
    status === 'served' ? 'Servido' : 'Cancelado'
  return <span className={cn('text-[10px] px-2 py-0.5 rounded-full', cls)}>{label}</span>
}
