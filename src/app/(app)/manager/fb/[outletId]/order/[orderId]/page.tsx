'use client'

/**
 * Order detail — Sprint 28 + 29.
 *
 * 28: adicionar/cancelar itens, status cozinha
 * 29: fechamento (cash/card/pix/charge_to_room), split bill, transferir mesa, vincular reserva
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Plus, X, Send, Star, AlertCircle, Search,
  ChefHat, CheckCircle2, Clock, Wallet, ArrowRightLeft,
  CreditCard, Banknote, BedDouble, Receipt, Lock,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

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

type Payment = {
  id: string
  amount: number
  method: string
  payer_name: string | null
  reference: string | null
  paid_at: string
  reservation_code: string | null
}

type ResLite = {
  id: string
  confirmation_code: string
  guest_name: string | null
  check_in: string
  check_out: string
  room_numbers: string[] | null
  folio_id: string | null
}

type Order = {
  id: string
  number: string
  status: string
  guests_count: number
  guest_name: string | null
  reservation_id: string | null
  reservation: ResLite | null
  subtotal: number
  service_charge: number
  discount: number
  total: number
  paid_amount: number
  remaining: number
  opened_at: string
  sent_at: string | null
  closed_at: string | null
  notes: string | null
  payment_method: string | null
  table: { id: string; number: string; location: string | null }
  outlet: { id: string; name: string; service_charge_pct: number }
  server: { id: string; name: string }
  items: OrderItem[]
  payments: Payment[]
}

type MenuItem = {
  id: string; name: string; description: string | null; price: number;
  station: string; allergens: string[]; is_signature: boolean; available: boolean;
}
type MenuCategory = { id: string; name: string; kind: string; sort_order: number; items: MenuItem[] }

type FreeTable = { id: string; number: string; capacity: number; location: string | null; status: string }

const METHODS = [
  { id: 'charge_to_room', label: 'Lançar no quarto', icon: <BedDouble size={14} strokeWidth={1.5} /> },
  { id: 'cash',           label: 'Dinheiro',         icon: <Banknote size={14} strokeWidth={1.5} /> },
  { id: 'card_credit',    label: 'Cartão crédito',   icon: <CreditCard size={14} strokeWidth={1.5} /> },
  { id: 'card_debit',     label: 'Cartão débito',    icon: <CreditCard size={14} strokeWidth={1.5} /> },
  { id: 'pix',            label: 'Pix',              icon: <Wallet size={14} strokeWidth={1.5} /> },
] as const

function fmtBRL(v: number): string {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}
function methodLabel(m: string): string {
  return METHODS.find(x => x.id === m)?.label || m
}
function stationLabel(s: string) {
  return s === 'bar' ? 'Bar' : s === 'kitchen' ? 'Cozinha' :
         s === 'cold_kitchen' ? 'Garde' : s === 'pastry' ? 'Confeitaria' :
         s === 'wine_cellar' ? 'Adega' : s
}

export default function OrderDetailPage() {
  const params = useParams<{ outletId: string; orderId: string }>()
  const router = useRouter()
  const outletId = params?.outletId
  const orderId = params?.orderId
  const { currentUser, loading: authLoading } = useAuth()
  const { tt } = useTheme()

  const [loading, setLoading] = useState(true)
  const [order, setOrder] = useState<Order | null>(null)
  const [menu, setMenu] = useState<MenuCategory[]>([])
  const [showAddPanel, setShowAddPanel] = useState(false)
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [specialReq, setSpecialReq] = useState<Record<string, string>>({})

  // Modais
  const [showCloseModal, setShowCloseModal] = useState(false)
  const [showTransferModal, setShowTransferModal] = useState(false)
  const [showLinkModal, setShowLinkModal] = useState(false)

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

  usePageBootstrap(load, setLoading)

  const filteredMenu = useMemo(() => {
    if (!search.trim()) return menu
    const q = search.toLowerCase()
    return menu
      .map(c => ({ ...c, items: c.items.filter(i =>
        i.name.toLowerCase().includes(q) || (i.description?.toLowerCase().includes(q) ?? false)) }))
      .filter(c => c.items.length > 0)
  }, [menu, search])

  async function handleAddItem(menuItemId: string) {
    if (!order) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fb_add_item', {
      p_order_id: order.id, p_menu_item_id: menuItemId, p_quantity: 1,
      p_special_request: specialReq[menuItemId]?.trim() || null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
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
    toast.success('Item cancelado'); load()
  }

  async function handleSendKitchen() {
    if (!order) return
    setBusy(true)
    const { error } = await supabase.rpc('fb_send_to_kitchen', { p_order_id: order.id })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Pedido enviado para a cozinha'); load()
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
        <Header title={tt('fb.order', 'Comanda')} />
        <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10">
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        </div>
      </div>
    )
  }

  const hasPending = order.items.some(i => i.status === 'pending')
  const isClosed = order.status === 'closed'
  const isCancelled = order.status === 'cancelled'
  const remaining = Number(order.remaining)
  const isPaid = remaining <= 0.01
  const hasServed = order.items.some(i => i.status === 'served')

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={`Comanda ${order.number}`} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href={`/manager/fb/${outletId}`}
          className="inline-flex items-center gap-1.5 text-xs text-ink-400 hover:text-ink-700">
          <ArrowLeft size={12} strokeWidth={1.5} /> {order.outlet.name}
        </Link>

        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">
                Comanda {order.number}
              </h1>
              {isClosed && (
                <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-sage-100 text-sage-700">
                  <Lock size={11} strokeWidth={1.5} />Fechada
                </span>
              )}
              {isCancelled && (
                <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-bone-100 text-ink-400">
                  Cancelada
                </span>
              )}
            </div>
            <p className="text-sm text-ink-400">
              Mesa {order.table.number} {order.table.location && <>· {order.table.location}</>} ·{' '}
              {order.guests_count} pax · {order.guest_name || '—'} · garçom {order.server?.name || '—'}
            </p>
            {order.reservation && (
              <p className="text-xs text-sage-700 mt-1 inline-flex items-center gap-1">
                <BedDouble size={11} strokeWidth={1.5} />
                Reserva {order.reservation.confirmation_code}
                {order.reservation.guest_name && <>· {order.reservation.guest_name}</>}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {!isClosed && !isCancelled && (
              <>
                {hasPending && (
                  <button onClick={handleSendKitchen} disabled={busy}
                    className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full inline-flex items-center gap-1.5 disabled:opacity-50">
                    <Send size={14} strokeWidth={1.5} />Enviar à cozinha
                  </button>
                )}
                <button onClick={() => setShowAddPanel(!showAddPanel)}
                  className="px-4 py-2 text-sm bg-sage-500 hover:bg-sage-600 text-white rounded-full inline-flex items-center gap-1.5">
                  <Plus size={14} strokeWidth={1.5} />{showAddPanel ? 'Fechar' : 'Adicionar item'}
                </button>
                <button onClick={() => setShowTransferModal(true)}
                  className="px-3 py-2 text-sm border border-bone-300 text-ink-500 hover:text-ink-700 hover:border-ink-300 rounded-full inline-flex items-center gap-1.5">
                  <ArrowRightLeft size={14} strokeWidth={1.5} />Transferir mesa
                </button>
                {!order.reservation_id && (
                  <button onClick={() => setShowLinkModal(true)}
                    className="px-3 py-2 text-sm border border-bone-300 text-ink-500 hover:text-ink-700 hover:border-ink-300 rounded-full inline-flex items-center gap-1.5">
                    <BedDouble size={14} strokeWidth={1.5} />Vincular reserva
                  </button>
                )}
                {hasServed && (
                  <button onClick={() => setShowCloseModal(true)}
                    className="px-4 py-2 text-sm bg-ink-700 hover:bg-ink-600 text-white rounded-full inline-flex items-center gap-1.5">
                    <Receipt size={14} strokeWidth={1.5} />Fechar conta
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Painel adicionar item */}
        {showAddPanel && !isClosed && (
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
                              <AlertCircle size={10} strokeWidth={1.5} />{item.allergens.join(', ')}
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

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Itens da comanda */}
          <div className="lg:col-span-2 space-y-4">
            <h2 className="font-display text-base text-ink-700">Itens da comanda</h2>
            <div className="card-luxury overflow-hidden">
              {order.items.length === 0 ? (
                <div className="py-10 text-center text-sm text-ink-400">
                  Comanda vazia. Adicione itens.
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
                      {!isClosed && !isCancelled && (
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
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Sidebar pagamento */}
          <div className="space-y-4">
            <div className="card-luxury p-5">
              <h3 className="font-display text-base text-ink-700 mb-3">Resumo</h3>
              <div className="space-y-1.5 text-sm">
                <div className="flex justify-between text-ink-500">
                  <span>Subtotal</span><span>{fmtBRL(Number(order.subtotal))}</span>
                </div>
                <div className="flex justify-between text-ink-500">
                  <span>Gorjeta {order.outlet.service_charge_pct}%</span>
                  <span>{fmtBRL(Number(order.service_charge))}</span>
                </div>
                {Number(order.discount) > 0 && (
                  <div className="flex justify-between text-clay-600">
                    <span>Desconto</span><span>−{fmtBRL(Number(order.discount))}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-bone-200 font-display text-2xl text-ink-700">
                  <span>Total</span><span>{fmtBRL(Number(order.total))}</span>
                </div>
              </div>

              {Number(order.paid_amount) > 0 && (
                <div className="mt-4 pt-4 border-t border-bone-200 space-y-1.5 text-sm">
                  <div className="flex justify-between text-sage-700 font-medium">
                    <span>Pago</span><span>{fmtBRL(Number(order.paid_amount))}</span>
                  </div>
                  {!isPaid && (
                    <div className="flex justify-between text-clay-600 font-medium">
                      <span>Falta</span><span>{fmtBRL(remaining)}</span>
                    </div>
                  )}
                </div>
              )}

              {order.payments.length > 0 && (
                <div className="mt-4 pt-4 border-t border-bone-200">
                  <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-2">Pagamentos</div>
                  <div className="space-y-1.5">
                    {order.payments.map(p => (
                      <div key={p.id} className="flex items-center justify-between text-xs">
                        <div>
                          <div className="text-ink-700">{methodLabel(p.method)}</div>
                          <div className="text-[10px] text-ink-400">
                            {p.payer_name && <>{p.payer_name} · </>}
                            {p.reference && <>{p.reference} · </>}
                            {p.reservation_code && <>quarto {p.reservation_code}</>}
                          </div>
                        </div>
                        <div className="font-medium text-sage-700">{fmtBRL(Number(p.amount))}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!isClosed && !isCancelled && hasServed && !isPaid && (
                <button onClick={() => setShowCloseModal(true)}
                  className="mt-4 w-full px-4 py-2 text-sm bg-ink-700 hover:bg-ink-600 text-white rounded-full inline-flex items-center justify-center gap-1.5">
                  <Receipt size={14} strokeWidth={1.5} />
                  {Number(order.paid_amount) > 0 ? 'Receber mais' : 'Receber pagamento'}
                </button>
              )}

              {isClosed && (
                <div className="mt-4 pt-4 border-t border-bone-200 text-[11px] text-sage-700 inline-flex items-center gap-1.5">
                  <Lock size={11} strokeWidth={1.5} />
                  Comanda fechada · {order.closed_at ? new Date(order.closed_at).toLocaleString(getBcpLocaleNow()) : ''}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {showCloseModal && (
        <CloseOrderModal order={order} onClose={() => setShowCloseModal(false)}
          onSuccess={() => { setShowCloseModal(false); load() }} />
      )}
      {showTransferModal && (
        <TransferTableModal order={order} onClose={() => setShowTransferModal(false)}
          onSuccess={() => { setShowTransferModal(false); load() }} />
      )}
      {showLinkModal && (
        <LinkReservationModal order={order} onClose={() => setShowLinkModal(false)}
          onSuccess={() => { setShowLinkModal(false); load() }} />
      )}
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
    status === 'pending' ? 'Aguardando' : status === 'preparing' ? 'Preparando' :
    status === 'ready' ? 'Pronto' : status === 'served' ? 'Servido' : 'Cancelado'
  return <span className={cn('text-[10px] px-2 py-0.5 rounded-full', cls)}>{label}</span>
}

// ─────────────────────────────────────────────────────────────────
// Modal: fechar conta (suporta total OU split parcial)
// ─────────────────────────────────────────────────────────────────

function CloseOrderModal({
  order, onClose, onSuccess,
}: { order: Order; onClose: () => void; onSuccess: () => void }) {
  const remaining = Number(order.remaining)
  const [mode, setMode] = useState<'full' | 'partial'>('full')
  const [method, setMethod] = useState<string>('charge_to_room')
  const [amount, setAmount] = useState<string>(remaining.toFixed(2))
  const [payerName, setPayerName] = useState('')
  const [reference, setReference] = useState('')
  const [resQuery, setResQuery] = useState('')
  const [reservations, setReservations] = useState<ResLite[]>([])
  const [selectedRes, setSelectedRes] = useState<string | null>(order.reservation_id)
  const [busy, setBusy] = useState(false)

  // Reservations search (debounced)
  useEffect(() => {
    if (method !== 'charge_to_room') return
    const tm = setTimeout(async () => {
      const { data } = await supabase.rpc('fb_active_reservations', { p_query: resQuery || null })
      const r = data as { ok: boolean; reservations: ResLite[] }
      setReservations(r?.reservations ?? [])
    }, 200)
    return () => clearTimeout(tm)
  }, [resQuery, method])

  async function handleSubmit() {
    const amt = mode === 'full' ? remaining : parseFloat(amount)
    if (!amt || amt <= 0) { toast.error('Valor inválido'); return }
    if (amt > remaining + 0.01) { toast.error(`Valor excede o restante (${fmtBRL(remaining)})`); return }
    if (method === 'charge_to_room' && !selectedRes) {
      toast.error('Selecione uma reserva'); return
    }

    setBusy(true)
    const { data, error } = await supabase.rpc('fb_register_payment', {
      p_order_id: order.id,
      p_amount: amt,
      p_method: method,
      p_reservation_id: method === 'charge_to_room' ? selectedRes : null,
      p_payer_name: payerName.trim() || null,
      p_reference: reference.trim() || null,
      p_notes: null,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string; order_closed?: boolean; remaining?: number }
    if (!r.ok) {
      toast.error(r.error === 'no_open_folio_for_reservation' ? 'Reserva não tem folio aberto' :
                  r.error === 'amount_exceeds_remaining' ? 'Valor excede o restante' :
                  r.error || 'Erro ao registrar pagamento')
      return
    }
    if (r.order_closed) toast.success('Comanda fechada e quitada')
    else toast.success(`Pagamento registrado · faltam ${fmtBRL(r.remaining ?? 0)}`)
    onSuccess()
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-700/30 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}>
      <div className="card-luxury p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-lg text-ink-700">Fechar conta · {fmtBRL(remaining)}</h3>
          <button onClick={onClose} className="text-ink-400 hover:text-ink-700">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* Toggle full / partial */}
        <div className="flex gap-2 mb-4 p-1 bg-bone-100 rounded-full text-xs">
          <button onClick={() => { setMode('full'); setAmount(remaining.toFixed(2)) }}
            className={cn('flex-1 py-1.5 rounded-full transition-colors',
              mode === 'full' ? 'bg-white shadow-sm text-ink-700' : 'text-ink-500')}>
            Pagar tudo
          </button>
          <button onClick={() => setMode('partial')}
            className={cn('flex-1 py-1.5 rounded-full transition-colors',
              mode === 'partial' ? 'bg-white shadow-sm text-ink-700' : 'text-ink-500')}>
            Dividir / parcial
          </button>
        </div>

        {mode === 'partial' && (
          <div className="space-y-3 mb-4">
            <div>
              <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">Valor</label>
              <input type="number" step="0.01" value={amount}
                onChange={e => setAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">Pagante (opc)</label>
              <input type="text" value={payerName}
                onChange={e => setPayerName(e.target.value)}
                placeholder="Nome de quem está pagando esta parte"
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
            </div>
          </div>
        )}

        {/* Métodos de pagamento */}
        <div className="mb-4">
          <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-2">Método</label>
          <div className="grid grid-cols-2 gap-2">
            {METHODS.map(m => (
              <button key={m.id} onClick={() => setMethod(m.id)}
                className={cn(
                  'px-3 py-2 rounded-lg text-sm border inline-flex items-center gap-2 transition-colors',
                  method === m.id
                    ? 'border-clay-400 bg-clay-50 text-ink-700'
                    : 'border-bone-200 text-ink-500 hover:border-bone-300'
                )}>
                {m.icon}{m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Charge to room — busca reservas */}
        {method === 'charge_to_room' && (
          <div className="mb-4">
            <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">Reserva</label>
            <div className="relative">
              <Search size={14} strokeWidth={1.5}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
              <input type="text" value={resQuery}
                onChange={e => setResQuery(e.target.value)}
                placeholder="Buscar por código ou hóspede…"
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
            </div>
            <div className="mt-2 max-h-40 overflow-y-auto space-y-1">
              {reservations.length === 0 ? (
                <div className="py-2 text-xs text-ink-400 text-center">Nenhuma reserva in-house encontrada.</div>
              ) : reservations.map(r => (
                <button key={r.id} onClick={() => setSelectedRes(r.id)}
                  className={cn(
                    'w-full text-left px-3 py-2 rounded-lg text-xs border',
                    selectedRes === r.id
                      ? 'border-clay-400 bg-clay-50'
                      : 'border-bone-200 hover:border-bone-300'
                  )}>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-ink-700">{r.confirmation_code}</span>
                    {r.room_numbers && r.room_numbers.length > 0 && (
                      <span className="text-[10px] text-ink-400">quarto {r.room_numbers.join(', ')}</span>
                    )}
                  </div>
                  <div className="text-ink-500 truncate">{r.guest_name || '—'}</div>
                  <div className="text-[10px] text-ink-400">
                    check-out {new Date(r.check_out).toLocaleDateString(getBcpLocaleNow())}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {(method === 'card_credit' || method === 'card_debit' || method === 'pix') && (
          <div className="mb-4">
            <label className="block text-[11px] uppercase tracking-wider text-ink-400 mb-1">Referência (opc)</label>
            <input type="text" value={reference}
              onChange={e => setReference(e.target.value)}
              placeholder={method.startsWith('card_') ? 'Visa **** 1234' : 'TXN ID Pix'}
              className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-bone-200">
          <button onClick={onClose} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">Cancelar</button>
          <button onClick={handleSubmit} disabled={busy}
            className="px-4 py-2 text-sm bg-ink-700 hover:bg-ink-600 text-white rounded-full disabled:opacity-50 inline-flex items-center gap-1.5">
            <Receipt size={14} strokeWidth={1.5} />
            {busy ? 'Registrando…' :
              mode === 'full' ? `Quitar ${fmtBRL(remaining)}` : `Receber ${fmtBRL(parseFloat(amount) || 0)}`}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Modal: transferir mesa
// ─────────────────────────────────────────────────────────────────

function TransferTableModal({
  order, onClose, onSuccess,
}: { order: Order; onClose: () => void; onSuccess: () => void }) {
  const [tables, setTables] = useState<FreeTable[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    (async () => {
      const { data } = await supabase.rpc('fb_list_tables', { p_outlet_id: order.outlet.id })
      const r = data as { ok: boolean; tables: FreeTable[] }
      const free = (r?.tables ?? []).filter(t => t.status === 'free' && t.id !== order.table.id)
      setTables(free)
    })()
  }, [order.outlet.id, order.table.id])

  async function handleTransfer(newTableId: string) {
    setBusy(true)
    const { data, error } = await supabase.rpc('fb_transfer_table', {
      p_order_id: order.id, p_new_table_id: newTableId,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro ao transferir'); return }
    toast.success('Mesa transferida'); onSuccess()
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-700/30 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="card-luxury p-6 max-w-md w-full" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-lg text-ink-700">Transferir mesa</h3>
          <button onClick={onClose} className="text-ink-400 hover:text-ink-700">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        <p className="text-xs text-ink-400 mb-3">
          Mesa atual: <span className="font-mono text-ink-700">{order.table.number}</span> ·
          {' '}selecione a nova mesa livre:
        </p>
        {tables.length === 0 ? (
          <div className="py-6 text-center text-sm text-ink-400">Nenhuma mesa livre no momento.</div>
        ) : (
          <div className="grid grid-cols-3 gap-2 max-h-64 overflow-y-auto">
            {tables.map(t => (
              <button key={t.id} onClick={() => handleTransfer(t.id)} disabled={busy}
                className="card-luxury p-3 text-left hover:bg-bone-50 disabled:opacity-50">
                <div className="font-display text-xl text-ink-700">{t.number}</div>
                <div className="text-[10px] text-ink-400">
                  {t.capacity} pax · {t.location || '—'}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Modal: vincular reserva (walk-in → in-house)
// ─────────────────────────────────────────────────────────────────

function LinkReservationModal({
  order, onClose, onSuccess,
}: { order: Order; onClose: () => void; onSuccess: () => void }) {
  const [query, setQuery] = useState('')
  const [reservations, setReservations] = useState<ResLite[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const tm = setTimeout(async () => {
      const { data } = await supabase.rpc('fb_active_reservations', { p_query: query || null })
      const r = data as { ok: boolean; reservations: ResLite[] }
      setReservations(r?.reservations ?? [])
    }, 200)
    return () => clearTimeout(tm)
  }, [query])

  async function handleLink(reservationId: string) {
    setBusy(true)
    const { data, error } = await supabase.rpc('fb_link_reservation', {
      p_order_id: order.id, p_reservation_id: reservationId,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
    toast.success('Reserva vinculada'); onSuccess()
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-700/30 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="card-luxury p-6 max-w-md w-full" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-lg text-ink-700">Vincular a reserva</h3>
          <button onClick={onClose} className="text-ink-400 hover:text-ink-700">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        <div className="relative mb-3">
          <Search size={14} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
          <input type="text" value={query} onChange={e => setQuery(e.target.value)}
            placeholder="Buscar por código ou hóspede…"
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
        </div>
        <div className="max-h-64 overflow-y-auto space-y-1">
          {reservations.length === 0 ? (
            <div className="py-6 text-center text-xs text-ink-400">Nenhuma reserva in-house.</div>
          ) : reservations.map(r => (
            <button key={r.id} onClick={() => handleLink(r.id)} disabled={busy}
              className="w-full text-left px-3 py-2 rounded-lg text-xs border border-bone-200 hover:border-clay-300 hover:bg-bone-50 disabled:opacity-50">
              <div className="flex items-center justify-between">
                <span className="font-mono text-ink-700">{r.confirmation_code}</span>
                {r.room_numbers && r.room_numbers.length > 0 && (
                  <span className="text-[10px] text-ink-400">quarto {r.room_numbers.join(', ')}</span>
                )}
              </div>
              <div className="text-ink-500 truncate">{r.guest_name || '—'}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
