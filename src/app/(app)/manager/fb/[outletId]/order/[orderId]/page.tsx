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
  CreditCard, Banknote, BedDouble, Receipt, Lock, Loader2, Printer, MonitorPlay,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import Header from '@/components/layout/Header'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import { useFbPrint } from '@/lib/printing/useFbPrint'

type OrderItem = {
  id: string
  item_name: string
  unit_price: number
  quantity: number
  line_total: number
  station: string
  status: 'pending' | 'preparing' | 'ready' | 'served' | 'cancelled'
  /** estado no KDS (migration 126): queued = na fila, cooking = em preparo */
  kds_state?: 'pending' | 'queued' | 'cooking' | 'ready' | 'served' | 'cancelled'
  fire_seq?: number | null
  special_request: string | null
  added_at: string
  sent_at?: string | null
  started_at?: string | null
  ready_at?: string | null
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
  const { confirm, ConfirmHost } = useConfirm()
  const { print, busy: printBusy } = useFbPrint(tt)
  const [kitchenAutoPrint, setKitchenAutoPrint] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !orderId) return
    setLoading(true)
    try {
      const [oRes, mRes, cRes] = await Promise.all([
        supabase.rpc('fb_get_order', { p_order_id: orderId }),
        supabase.rpc('fb_get_menu', { p_outlet_id: outletId }),
        supabase.rpc('fb_kds_config', { p_outlet_id: outletId }),
      ])
      const cfg = cRes.data as { ok: boolean; print?: { kitchen_auto_print?: boolean } } | null
      setKitchenAutoPrint(!!(cfg?.ok && cfg.print?.kitchen_auto_print))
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
    } finally {
      setLoading(false)
    }
  }, [authLoading, currentUser, orderId, outletId, router])

  usePageBootstrap(load, setLoading)

  // Atualização silenciosa (sem skeleton): KDS muda status dos itens.
  const refreshOrder = useCallback(async () => {
    if (!orderId) return
    const { data, error } = await supabase.rpc('fb_get_order', { p_order_id: orderId })
    const r = data as { ok: boolean; order?: Order } | null
    if (!error && r?.ok && r.order) setOrder(r.order)
  }, [orderId])

  // Realtime: cozinha marcou pronto/entregue → comanda reflete na hora.
  useEffect(() => {
    if (!orderId) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const refresh = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { void refreshOrder() }, 300)
    }
    const channel = supabase
      .channel(`fb-order-${orderId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fb_order_items', filter: `order_id=eq.${orderId}` }, refresh)
      .subscribe()
    const poll = setInterval(() => { if (document.visibilityState === 'visible') void refreshOrder() }, 20_000)
    return () => {
      if (timer) clearTimeout(timer)
      clearInterval(poll)
      supabase.removeChannel(channel)
    }
  }, [orderId, refreshOrder])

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
    const ok = await confirm({ title: 'Cancelar este item?', description: 'O item sai da comanda e da cozinha.', confirmLabel: 'Cancelar item', cancelLabel: 'Voltar', variant: 'danger' })
    if (!ok) return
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
    const { data, error } = await supabase.rpc('fb_send_to_kitchen', { p_order_id: order.id })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string; fire_seq?: number | null } | null
    if (!r?.ok) { toast.error(r?.error || 'Erro'); return }
    toast.success('Pedido enviado para a cozinha')
    await refreshOrder()
    if (kitchenAutoPrint && r.fire_seq) void print(order.id, 'kitchen', { fireSeq: r.fire_seq, auto: true })
  }

  async function handleMarkStatus(itemId: string, status: 'preparing' | 'ready' | 'served') {
    const { data, error } = await supabase.rpc('fb_mark_item_status', {
      p_order_item_id: itemId, p_status: status,
    })
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string }
    if (!r.ok) { toast.error(r.error || 'Erro'); return }
    void refreshOrder()
  }

  if (loading || !order) {
    return (
      <div className="page-enter">
        <Header title={tt('fb.order', 'Comanda')} />
        <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6" aria-busy="true">
          <div className="space-y-3">
            <div className="h-3 w-32 rounded-full skeleton-shimmer" />
            <div className="h-10 w-72 rounded-full skeleton-shimmer" />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 h-80 rounded-[20px] skeleton-shimmer" />
            <div className="h-64 rounded-[20px] skeleton-shimmer" />
          </div>
          <p className="mono-label text-center">Carregando…</p>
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
  const hasSent = order.items.some(i => i.fire_seq != null && i.status !== 'pending')
  const readyCount = order.items.filter(i => i.status === 'ready').length
  const hasItems = order.items.some(i => i.status !== 'cancelled')

  return (
    <div className="page-enter">
      <Header title={`Comanda ${order.number}`} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Link href={`/manager/fb/${outletId}`}
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-3">
          <ArrowLeft size={13} strokeWidth={1.5} /> {order.outlet.name}
        </Link>

        <Reveal className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <p className="kicker">{order.outlet.name} · mesa {order.table.number}</p>
            <div className="flex items-center gap-3 mt-2 flex-wrap">
              <h1 className="font-display text-ink-700 leading-[1.02] tracking-[-0.025em] text-[34px] md:text-[44px]">
                Comanda <span className="font-mono text-[0.7em] tracking-normal align-middle">{order.number}</span>
              </h1>
              {isClosed && (
                <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full border border-sage-200 bg-sage-100 text-sage-700">
                  <Lock size={11} strokeWidth={1.5} />Fechada
                </span>
              )}
              {isCancelled && (
                <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full border border-cc-border bg-bone-100 text-ink-400">
                  Cancelada
                </span>
              )}
            </div>
            <p className="text-sm text-ink-400 mt-2">
              Mesa {order.table.number} {order.table.location && <>· {order.table.location}</>} ·{' '}
              {order.guests_count} pax · {order.guest_name || '—'} · garçom {order.server?.name || '—'}
            </p>
            {order.reservation && (
              <p className="text-xs text-sage-700 mt-2 inline-flex items-center gap-1.5 rounded-full border border-sage-200 bg-sage-50 px-2.5 py-1">
                <BedDouble size={12} strokeWidth={1.5} />
                Reserva <span className="font-mono">{order.reservation.confirmation_code}</span>
                {order.reservation.guest_name && <>· {order.reservation.guest_name}</>}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {!isClosed && !isCancelled && (
              <>
                {hasPending && (
                  <button onClick={handleSendKitchen} disabled={busy}
                    className="cc-btn-primary">
                    <Send size={14} strokeWidth={1.5} />Enviar à cozinha
                  </button>
                )}
                <button onClick={() => setShowAddPanel(!showAddPanel)}
                  aria-expanded={showAddPanel}
                  className="px-4 py-2.5 text-sm bg-sage-500 hover:bg-sage-600 text-bone-50 tap-press rounded-full inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh">
                  {showAddPanel ? <X size={14} strokeWidth={1.5} /> : <Plus size={14} strokeWidth={1.5} />}{showAddPanel ? 'Fechar' : 'Adicionar item'}
                </button>
                <button onClick={() => setShowTransferModal(true)}
                  className="cc-btn-secondary">
                  <ArrowRightLeft size={14} strokeWidth={1.5} />Transferir mesa
                </button>
                {!order.reservation_id && (
                  <button onClick={() => setShowLinkModal(true)}
                    className="cc-btn-secondary">
                    <BedDouble size={14} strokeWidth={1.5} />Vincular reserva
                  </button>
                )}
                {hasItems && (
                  <button onClick={() => void print(order.id, 'prebill')} disabled={printBusy === 'prebill'}
                    className="cc-btn-secondary" title={tt('fb.print.prebill', 'Pré-conta')}>
                    {printBusy === 'prebill' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Printer size={14} strokeWidth={1.5} />}
                    {tt('fb.print.prebill', 'Pré-conta')}
                  </button>
                )}
                {hasServed && (
                  <button onClick={() => setShowCloseModal(true)}
                    className="px-4 py-2.5 text-sm bg-ink-700 hover:bg-ink-600 text-bone-50 dark:bg-bone-100 dark:text-ink-700 tap-press rounded-full inline-flex items-center gap-1.5 transition-colors duration-mh-fast ease-mh">
                    <Receipt size={14} strokeWidth={1.5} />Fechar conta
                  </button>
                )}
              </>
            )}
          </div>
        </Reveal>

        {/* Painel adicionar item */}
        {showAddPanel && !isClosed && (
          <div className="glass-strong rounded-[20px] p-5 animate-slide-up">
            <div className="flex items-center gap-2.5 mb-4 rounded-full bg-bone-100 px-4 py-2">
              <Search size={15} strokeWidth={1.5} className="text-ink-400" />
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Buscar no cardápio…" autoFocus
                className="flex-1 bg-transparent border-0 p-0 outline-none focus:ring-0 text-sm text-ink-700 placeholder:text-ink-300" />
            </div>
            <div className="space-y-4 max-h-[500px] overflow-y-auto">
              {filteredMenu.map(c => (
                <div key={c.id}>
                  <div className="kicker mb-2">{c.name}</div>
                  <div className="space-y-1">
                    {c.items.map(item => (
                      <div key={item.id} className={cn(
                        'flex items-center justify-between gap-3 py-2 px-3 rounded-[14px] transition-colors duration-mh-fast ease-mh hover:bg-sage-500/5',
                        !item.available && 'opacity-50'
                      )}>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-sm text-ink-700">{item.name}</span>
                            {item.is_signature && <Star size={11} strokeWidth={1.5} fill="currentColor" className="text-clay-400" />}
                            <span className="font-mono text-[11px] text-ink-400 ml-1 tabular-nums">{fmtBRL(item.price)}</span>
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
                          className="input !w-32 !rounded-full !px-3 !py-1 !text-xs" />
                        <button onClick={() => handleAddItem(item.id)} disabled={!item.available || busy}
                          className="cc-btn-secondary !px-3 !py-1 !text-xs">
                          <Plus size={12} strokeWidth={1.5} />Adicionar
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {filteredMenu.length === 0 && (
                <div className="py-6 mono-label text-center">nada encontrado</div>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Itens da comanda */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-baseline justify-between gap-3 flex-wrap">
              <h2 className="font-display text-xl text-ink-700">Itens da comanda</h2>
              <div className="flex items-center gap-2">
                {readyCount > 0 && (
                  <span className="text-[11px] px-2.5 py-1 rounded-full border border-sage-200 bg-sage-100 text-sage-700 inline-flex items-center gap-1" aria-live="polite">
                    <CheckCircle2 size={11} strokeWidth={1.5} />{readyCount} {tt('fb.kds.readyToServe', 'pronto(s) para servir')}
                  </span>
                )}
                {hasSent && (
                  <button onClick={() => void print(order.id, 'kitchen')} disabled={printBusy === 'kitchen'}
                    className="cc-btn-ghost !px-2.5 !py-1 !text-xs" title={tt('fb.print.kitchenReprint', 'Reimprimir última via de cozinha')}>
                    <Printer size={12} strokeWidth={1.5} />{tt('fb.print.kitchen', 'Via de cozinha')}
                  </button>
                )}
                <Link href={`/staff/kds/${outletId}`} className="cc-btn-ghost !px-2.5 !py-1 !text-xs">
                  <MonitorPlay size={12} strokeWidth={1.5} />KDS
                </Link>
                <span className="mono-label">{order.items.length} itens</span>
              </div>
            </div>
            <div className="card-luxury overflow-hidden">
              {order.items.length === 0 ? (
                <EmptyState icon={<ChefHat size={28} strokeWidth={1.5} />} title="Comanda vazia." description="Adicione o primeiro item do cardápio." className="py-12" />
              ) : (
                <div className="divide-y divide-cc-border">
                  {order.items.map(it => (
                    <div key={it.id} className={cn(
                      'p-4 flex items-center justify-between gap-3',
                      it.status === 'cancelled' && 'opacity-40 line-through'
                    )}>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-ink-700">{it.quantity}× {it.item_name}</span>
                          <ItemStatusPill status={it.status} kdsState={it.kds_state} />
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[10px] text-ink-400 uppercase tracking-[0.08em] mt-1">
                          <span className="inline-flex items-center gap-1">
                            <ChefHat size={10} strokeWidth={1.5} />{stationLabel(it.station)}
                          </span>
                          {it.special_request && (
                            <span className="text-clay-600 normal-case tracking-normal font-sans text-[11px]">&ldquo;{it.special_request}&rdquo;</span>
                          )}
                        </div>
                      </div>
                      <div className="font-mono text-[14px] font-medium tabular-nums text-ink-700 whitespace-nowrap">
                        {fmtBRL(Number(it.line_total))}
                      </div>
                      {!isClosed && !isCancelled && (
                        <div className="flex gap-1">
                          {it.status === 'preparing' && (
                            <button onClick={() => handleMarkStatus(it.id, 'ready')}
                              className="text-[11px] px-2.5 py-1 rounded-full border border-clay-200 bg-clay-50 text-clay-600 hover:bg-clay-100 tap-press inline-flex items-center gap-1 transition-colors duration-mh-fast ease-mh">
                              <Clock size={11} strokeWidth={1.5} />Pronto
                            </button>
                          )}
                          {(it.status === 'ready' || it.status === 'preparing') && (
                            <button onClick={() => handleMarkStatus(it.id, 'served')}
                              className="text-[11px] px-2.5 py-1 rounded-full border border-sage-200 bg-sage-50 text-sage-700 hover:bg-sage-100 tap-press inline-flex items-center gap-1 transition-colors duration-mh-fast ease-mh">
                              <CheckCircle2 size={11} strokeWidth={1.5} />Servir
                            </button>
                          )}
                          {it.status !== 'served' && it.status !== 'cancelled' && (
                            <button onClick={() => handleRemoveItem(it.id)}
                              aria-label="Remover item"
                              className="text-[11px] p-1.5 rounded-full text-ink-400 hover:text-alert-soft hover:bg-alert-soft/10 tap-press transition-colors duration-mh-fast ease-mh">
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
            <div className="card-luxury p-5 md:p-6 lg:sticky lg:top-24">
              <p className="kicker mb-4">Resumo</p>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between text-ink-500">
                  <span>Subtotal</span><span className="font-mono tabular-nums">{fmtBRL(Number(order.subtotal))}</span>
                </div>
                <div className="flex justify-between text-ink-500">
                  <span>Serviço {order.outlet.service_charge_pct}%</span>
                  <span className="font-mono tabular-nums">{fmtBRL(Number(order.service_charge))}</span>
                </div>
                {Number(order.discount) > 0 && (
                  <div className="flex justify-between text-clay-600">
                    <span>Desconto</span><span className="font-mono tabular-nums">−{fmtBRL(Number(order.discount))}</span>
                  </div>
                )}
                <div className="flex items-baseline justify-between pt-3 mt-1 border-t border-cc-border">
                  <span className="font-display text-xl text-ink-700">Total</span>
                  <CountUp value={Number(order.total) || 0} format={fmtBRL} className="font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
                </div>
              </div>

              {Number(order.paid_amount) > 0 && (
                <div className="mt-4 pt-4 border-t border-cc-border space-y-2 text-sm">
                  <div className="flex justify-between text-sage-700 font-medium">
                    <span>Pago</span><span className="font-mono tabular-nums">{fmtBRL(Number(order.paid_amount))}</span>
                  </div>
                  {!isPaid && (
                    <div className="flex justify-between rounded-[12px] border border-status-attention-border bg-status-attention-soft px-3 py-2 text-status-attention-text font-medium">
                      <span>Falta</span><span className="font-mono tabular-nums">{fmtBRL(remaining)}</span>
                    </div>
                  )}
                </div>
              )}

              {order.payments.length > 0 && (
                <div className="mt-4 pt-4 border-t border-cc-border">
                  <div className="kicker mb-2">Pagamentos</div>
                  <div className="space-y-1.5">
                    {order.payments.map(p => (
                      <div key={p.id} className="flex items-center justify-between text-xs">
                        <div>
                          <div className="text-ink-700">{methodLabel(p.method)}</div>
                          <div className="font-mono text-[10px] text-ink-400">
                            {p.payer_name && <>{p.payer_name} · </>}
                            {p.reference && <>{p.reference} · </>}
                            {p.reservation_code && <>quarto {p.reservation_code}</>}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <div className="font-mono tabular-nums font-medium text-sage-700">{fmtBRL(Number(p.amount))}</div>
                          <button onClick={() => void print(order.id, 'receipt', { paymentId: p.id })} disabled={printBusy === 'receipt'}
                            className="p-1 rounded-full text-ink-400 hover:text-ink-700 hover:bg-sage-500/10 tap-press"
                            aria-label={tt('fb.print.receipt', 'Imprimir recibo')} title={tt('fb.print.receipt', 'Imprimir recibo')}>
                            <Printer size={12} strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!isClosed && !isCancelled && hasServed && !isPaid && (
                <button onClick={() => setShowCloseModal(true)}
                  className="mt-5 w-full cc-btn-secondary">
                  <Receipt size={14} strokeWidth={1.5} />
                  {Number(order.paid_amount) > 0 ? 'Receber mais' : 'Receber pagamento'}
                </button>
              )}

              {isClosed && (
                <div className="mt-4 pt-4 border-t border-cc-border space-y-3">
                  <div className="font-mono text-[11px] text-sage-700 inline-flex items-center gap-1.5">
                    <Lock size={11} strokeWidth={1.5} />
                    Comanda fechada · {order.closed_at ? new Date(order.closed_at).toLocaleString(getBcpLocaleNow()) : ''}
                  </div>
                  {order.payments.length > 0 && (
                    <button onClick={() => void print(order.id, 'receipt')} disabled={printBusy === 'receipt'} className="w-full cc-btn-secondary">
                      {printBusy === 'receipt' ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Printer size={14} strokeWidth={1.5} />}
                      {tt('fb.print.receiptButton', 'Imprimir recibo')}
                    </button>
                  )}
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
      <ConfirmHost />
    </div>
  )
}

function ItemStatusPill({ status, kdsState }: { status: OrderItem['status']; kdsState?: OrderItem['kds_state'] }) {
  const queued = status === 'preparing' && kdsState === 'queued'
  const cls =
    status === 'pending'    ? 'bg-bone-100 text-ink-500 border-cc-border' :
    queued                  ? 'bg-bone-100 text-ink-600 border-cc-border' :
    status === 'preparing'  ? 'bg-clay-50 text-clay-600 border-clay-200' :
    status === 'ready'      ? 'bg-sage-100 text-sage-700 border-sage-300 font-medium' :
    status === 'served'     ? 'bg-sage-50 text-sage-700 border-sage-200' :
                              'bg-bone-100 text-ink-400 border-cc-border'
  const label =
    status === 'pending' ? 'Aguardando envio' : queued ? 'Na fila' : status === 'preparing' ? 'Preparando' :
    status === 'ready' ? 'Pronto' : status === 'served' ? 'Servido' : 'Cancelado'
  return <span className={cn('text-[10.5px] px-2 py-0.5 rounded-full border whitespace-nowrap no-underline', cls)}>{label}</span>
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
    // Valor total → fb_close_order (quita o restante e fecha a comanda numa
    // operação); parcial → fb_register_payment.
    const { data, error } = mode === 'full'
      ? await supabase.rpc('fb_close_order', {
          p_order_id: order.id,
          p_method: method,
          p_reservation_id: method === 'charge_to_room' ? selectedRes : null,
          p_reference: reference.trim() || null,
          p_notes: payerName.trim() ? `Pagante: ${payerName.trim()}` : null,
        })
      : await supabase.rpc('fb_register_payment', {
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
                  r.error === 'already_closed' ? 'Comanda já fechada' :
                  r.error || 'Erro ao registrar pagamento')
      return
    }
    if (r.order_closed) toast.success('Comanda fechada e quitada')
    else toast.success(`Pagamento registrado · faltam ${fmtBRL(r.remaining ?? 0)}`)
    onSuccess()
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4"
      onClick={onClose}>
      <div className="glass-strong liquid-edge rounded-t-[28px] md:rounded-[28px] p-6 max-w-lg w-full max-h-[92vh] overflow-y-auto animate-scale-in" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-[24px] leading-tight text-ink-700">Fechar conta · {fmtBRL(remaining)}</h3>
          <button onClick={onClose} className="cc-btn-ghost !p-2" aria-label="Fechar">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* Toggle full / partial */}
        <div className="flex gap-1 mb-5 p-1 glass-subtle !rounded-full text-xs">
          <button onClick={() => { setMode('full'); setAmount(remaining.toFixed(2)) }}
            className={cn('flex-1 py-2 rounded-full border border-transparent transition-colors duration-mh-fast ease-mh',
              mode === 'full' ? 'mh-nav-pill text-ink-700' : 'text-ink-500 hover:text-ink-700')}>
            Pagar tudo
          </button>
          <button onClick={() => setMode('partial')}
            className={cn('flex-1 py-2 rounded-full border border-transparent transition-colors duration-mh-fast ease-mh',
              mode === 'partial' ? 'mh-nav-pill text-ink-700' : 'text-ink-500 hover:text-ink-700')}>
            Dividir / parcial
          </button>
        </div>

        {mode === 'partial' && (
          <div className="space-y-3 mb-4">
            <div>
              <label className="cc-label">Valor</label>
              <input type="number" step="0.01" value={amount}
                onChange={e => setAmount(e.target.value)}
                className="input !py-2.5 !text-sm font-mono tabular-nums" />
            </div>
            <div>
              <label className="cc-label">Pagante (opc)</label>
              <input type="text" value={payerName}
                onChange={e => setPayerName(e.target.value)}
                placeholder="Nome de quem está pagando esta parte"
                className="input !py-2.5 !text-sm" />
            </div>
          </div>
        )}

        {/* Métodos de pagamento */}
        <div className="mb-4">
          <label className="cc-label !mb-2">Método</label>
          <div className="grid grid-cols-2 gap-2">
            {METHODS.map(m => (
              <button key={m.id} onClick={() => setMethod(m.id)}
                className={cn(
                  'px-3 py-2.5 rounded-[14px] text-sm border inline-flex items-center gap-2 tap-press transition-colors duration-mh-fast ease-mh',
                  method === m.id
                    ? 'border-clay-400 bg-clay-400/10 text-ink-700'
                    : 'border-cc-border text-ink-500 hover:border-sage-300 hover:bg-sage-500/5'
                )}>
                {m.icon}{m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Charge to room — busca reservas */}
        {method === 'charge_to_room' && (
          <div className="mb-4">
            <label className="cc-label">Reserva</label>
            <div className="relative">
              <Search size={14} strokeWidth={1.5}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 z-10 pointer-events-none" />
              <input type="text" value={resQuery}
                onChange={e => setResQuery(e.target.value)}
                placeholder="Buscar por código ou hóspede…"
                className="input !pl-9 !py-2.5 !text-sm" />
            </div>
            <div className="mt-2 max-h-40 overflow-y-auto space-y-1">
              {reservations.length === 0 ? (
                <div className="py-3 mono-label text-center">nenhuma reserva in-house</div>
              ) : reservations.map(r => (
                <button key={r.id} onClick={() => setSelectedRes(r.id)}
                  className={cn(
                    'w-full text-left px-3 py-2 rounded-[14px] text-xs border transition-colors duration-mh-fast ease-mh',
                    selectedRes === r.id
                      ? 'border-clay-400 bg-clay-400/10'
                      : 'border-cc-border hover:border-sage-300 hover:bg-sage-500/5'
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
            <label className="cc-label">Referência (opc)</label>
            <input type="text" value={reference}
              onChange={e => setReference(e.target.value)}
              placeholder={method.startsWith('card_') ? 'Visa **** 1234' : 'TXN ID Pix'}
              className="input !py-2.5 !text-sm" />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-4 border-t border-cc-border">
          <button onClick={onClose} className="cc-btn-ghost">Cancelar</button>
          <button onClick={handleSubmit} disabled={busy}
            className="cc-btn-primary">
            {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Receipt size={14} strokeWidth={1.5} />}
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
    <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4" onClick={onClose}>
      <div className="glass-strong rounded-t-[28px] md:rounded-[28px] p-6 max-w-md w-full animate-scale-in" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-[24px] leading-tight text-ink-700">Transferir mesa</h3>
          <button onClick={onClose} className="cc-btn-ghost !p-2" aria-label="Fechar">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        <p className="text-[13px] text-ink-500 mb-4">
          Mesa atual <span className="font-mono text-ink-700">{order.table.number}</span>. Escolha uma mesa livre.
        </p>
        {tables.length === 0 ? (
          <div className="rounded-[14px] bg-bone-100 py-6 text-center">
            <p className="font-display text-lg text-ink-700">Nenhuma mesa livre.</p>
            <p className="mono-label mt-1">tente de novo em instantes</p>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2 max-h-64 overflow-y-auto">
            {tables.map(t => (
              <button key={t.id} onClick={() => handleTransfer(t.id)} disabled={busy}
                className="rounded-[14px] border border-cc-border bg-bone-100 p-3 text-left tap-press transition-colors duration-mh-fast ease-mh hover:border-sage-300 hover:bg-sage-500/10 disabled:opacity-50">
                <div className="font-display text-xl text-ink-700 tabular-nums">{t.number}</div>
                <div className="font-mono text-[10px] text-ink-400">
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
    <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4" onClick={onClose}>
      <div className="glass-strong rounded-t-[28px] md:rounded-[28px] p-6 max-w-md w-full animate-scale-in" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-[24px] leading-tight text-ink-700">Vincular a reserva</h3>
          <button onClick={onClose} className="cc-btn-ghost !p-2" aria-label="Fechar">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        <div className="relative mb-3">
          <Search size={14} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 z-10 pointer-events-none" />
          <input type="text" value={query} onChange={e => setQuery(e.target.value)}
            placeholder="Buscar por código ou hóspede…"
            className="input !pl-9 !py-2.5 !text-sm" />
        </div>
        <div className="max-h-64 overflow-y-auto space-y-1">
          {reservations.length === 0 ? (
            <div className="py-6 mono-label text-center">nenhuma reserva in-house</div>
          ) : reservations.map(r => (
            <button key={r.id} onClick={() => handleLink(r.id)} disabled={busy}
              className="w-full text-left px-3 py-2 rounded-[14px] text-xs border border-cc-border hover:border-sage-300 hover:bg-sage-500/10 tap-press transition-colors duration-mh-fast ease-mh disabled:opacity-50">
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
