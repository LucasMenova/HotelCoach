'use client'

/**
 * Lavanderia — kanban de ordens de lavanderia.
 *
 * Tipos:
 *   · guest  — roupa do hóspede (cobra extra, posta no folio)
 *   · linen  — enxoval (lençol, fronha, edredom)
 *   · towel  — toalhas
 *
 * Kanban (status):
 *   queued → collected → washing → drying → folded → delivered
 *
 * Quando ordem 'guest' chega em 'delivered' E charge_to_folio=true,
 * RPC posta automaticamente folio_item kind='laundry' no folio do hóspede.
 *
 * Visual (Design System v3): colunas em vidro, card desliza para a
 * próxima coluna ao avançar (Framer layoutId). Skeleton só na 1ª carga.
 */
import { useCallback, useEffect, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Plus, X, Save, ArrowRight, User, Sparkles, Bed, Truck, Shirt } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { laundryOrderMapper, roomMapper } from '@/lib/db-mappers'
import type { LaundryOrder, LaundryStatus, LaundryKind, Room } from '@/lib/types'
import { Reveal } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { useConfirm } from '@/components/shared/ConfirmDialog'

const KIND_LABEL: Record<LaundryKind, { label: string; icon: typeof User }> = {
  guest: { label: 'Hóspede', icon: User },
  linen: { label: 'Enxoval', icon: Bed },
  towel: { label: 'Toalhas', icon: Sparkles },
}

const KANBAN_STATUSES: LaundryStatus[] = ['queued', 'collected', 'washing', 'drying', 'folded', 'delivered']
const STATUS_LABEL: Record<LaundryStatus, string> = {
  queued: 'Na fila',
  collected: 'Coletado',
  washing: 'Lavando',
  drying: 'Secando',
  folded: 'Dobrado',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
}

// Progressão de cor: fila neutra → ember (em mãos) → verdigris (pronto)
const STATUS_DOT: Record<LaundryStatus, string> = {
  queued: 'bg-ink-200',
  collected: 'bg-clay-300',
  washing: 'bg-clay-400',
  drying: 'bg-sage-300',
  folded: 'bg-sage-400',
  delivered: 'bg-sage-600',
  cancelled: 'bg-alert-soft',
}

type FormState = {
  kind: LaundryKind
  roomId: string
  laundryVendor: 'in_house' | 'outsourced'
  externalVendorName: string
  totalPieces: string
  totalAmount: string
  chargeToFolio: boolean
  notes: string
}

const emptyForm: FormState = {
  kind: 'guest',
  roomId: '',
  laundryVendor: 'in_house',
  externalVendorName: '',
  totalPieces: '1',
  totalAmount: '0',
  chargeToFolio: false,
  notes: '',
}

export default function LaundryPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const { confirm, ConfirmHost } = useConfirm()
  const [orders, setOrders] = useState<LaundryOrder[]>([])
  const [rooms, setRooms] = useState<Room[]>([])
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)
  const [kindFilter, setKindFilter] = useState<'all' | LaundryKind>('all')

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [ordersRes, roomsRes] = await Promise.all([
        supabase.from('laundry_orders').select('*').eq('property_id', propertyId).order('requested_at', { ascending: false }),
        supabase.from('rooms').select('*').eq('property_id', propertyId).eq('active', true).order('number'),
      ])
      setOrders((ordersRes.data ?? []).map(laundryOrderMapper.fromDb))
      setRooms((roomsRes.data ?? []).map(roomMapper.fromDb))
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const create = async () => {
    if (!propertyId) return
    setBusy(true)
    const id = `lo_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
    const { error } = await supabase.from('laundry_orders').insert({
      id,
      property_id: propertyId,
      kind: form.kind,
      room_id: form.roomId || null,
      laundry_vendor: form.laundryVendor,
      external_vendor_name: form.laundryVendor === 'outsourced' ? form.externalVendorName.trim() || null : null,
      status: 'queued',
      total_pieces: parseInt(form.totalPieces) || 1,
      total_amount: parseFloat(form.totalAmount) || 0,
      charge_to_folio: form.kind === 'guest' && form.chargeToFolio,
      requested_at: new Date().toISOString(),
      requested_by: currentUser?.id ?? null,
      notes: form.notes.trim() || null,
    })
    if (error) { toast.error(error.message); setBusy(false); return }
    toast.success('Ordem criada')
    setShowForm(false)
    setForm(emptyForm)
    setBusy(false)
    load()
  }

  const advance = async (order: LaundryOrder, newStatus: LaundryStatus) => {
    const { error } = await supabase.rpc('advance_laundry_status', {
      p_order_id: order.id,
      p_new_status: newStatus,
    })
    if (error) { toast.error(error.message); return }
    toast.success(`Movido pra ${STATUS_LABEL[newStatus]}`)
    load()
  }

  const cancel = async (order: LaundryOrder) => {
    if (!(await confirm({ title: 'Cancelar esta ordem?', description: 'A ordem sai da fila da lavanderia.', confirmLabel: 'Cancelar ordem', cancelLabel: 'Voltar', variant: 'danger' }))) return
    await advance(order, 'cancelled')
  }

  const filtered = kindFilter === 'all' ? orders : orders.filter(o => o.kind === kindFilter)

  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion
  const activeCount = orders.filter(o => o.status !== 'delivered' && o.status !== 'cancelled').length

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.laundry', 'Lavanderia')} />
      <div className="mx-auto max-w-[1600px] px-6 md:px-10 py-8 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <p className="kicker mb-2">Operação · Lavanderia</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">Lavanderia</h1>
            <p className="mono-label mt-2.5 tabular-nums">
              {orders.length} {orders.length === 1 ? 'ordem' : 'ordens'} · {activeCount} em andamento
            </p>
          </div>
          {!showForm && (
            <button onClick={() => setShowForm(true)} className="cc-btn-primary">
              <Plus size={15} strokeWidth={1.5} />
              Nova ordem
            </button>
          )}
        </Reveal>

        {/* Filtro tipo */}
        <div role="tablist" aria-label="Filtrar por tipo"
          className="glass-subtle rounded-full p-1 inline-flex items-center gap-0.5 max-w-full overflow-x-auto">
          {(['all', 'guest', 'linen', 'towel'] as const).map(k => {
            const active = kindFilter === k
            const count = k === 'all' ? orders.length : orders.filter(o => o.kind === k).length
            const Icon = k === 'all' ? Shirt : KIND_LABEL[k].icon
            return (
              <button
                key={k}
                role="tab"
                aria-selected={active}
                onClick={() => setKindFilter(k)}
                className={cn(
                  'relative inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs rounded-full whitespace-nowrap',
                  'transition-colors duration-mh-fast ease-mh tap-press',
                  active ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-mh-ink-primary',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="laundry-filter-pill"
                    aria-hidden
                    className="absolute inset-0 rounded-full mh-nav-pill"
                    transition={lite ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
                  />
                )}
                <Icon size={13} strokeWidth={1.5} className="relative" />
                <span className="relative">{k === 'all' ? 'Todos' : KIND_LABEL[k].label}</span>
                <span className={cn(
                  'relative font-mono text-[10px] tabular-nums px-1.5 py-px rounded-full',
                  active ? 'bg-sage-100 text-sage-700' : 'text-ink-300',
                )}>{count}</span>
              </button>
            )
          })}
        </div>

        {/* Form criar */}
        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 space-y-5 animate-scale-in">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="kicker mb-1">Lavanderia</p>
                <h3 className="font-display text-[22px] leading-tight text-ink-700">Nova ordem</h3>
              </div>
              <button onClick={() => { setShowForm(false); setForm(emptyForm) }} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label="Tipo">
                <select
                  value={form.kind}
                  onChange={e => setForm({ ...form, kind: e.target.value as LaundryKind })}
                  className="input"
                >
                  {Object.entries(KIND_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Quarto (opcional)">
                <select
                  value={form.roomId}
                  onChange={e => setForm({ ...form, roomId: e.target.value })}
                  className="input"
                >
                  <option value="">Sem quarto</option>
                  {rooms.map(r => <option key={r.id} value={r.id}>#{r.number}</option>)}
                </select>
              </Field>
              <Field label="Lavanderia">
                <select
                  value={form.laundryVendor}
                  onChange={e => setForm({ ...form, laundryVendor: e.target.value as 'in_house' | 'outsourced' })}
                  className="input"
                >
                  <option value="in_house">Interna</option>
                  <option value="outsourced">Terceirizada</option>
                </select>
              </Field>
              {form.laundryVendor === 'outsourced' && (
                <Field label="Nome da terceirizada">
                  <input
                    value={form.externalVendorName}
                    onChange={e => setForm({ ...form, externalVendorName: e.target.value })}
                    className="input"
                    placeholder="Lavanderia Sol"
                  />
                </Field>
              )}
              <Field label="Total de peças">
                <input
                  type="number" min="1"
                  value={form.totalPieces}
                  onChange={e => setForm({ ...form, totalPieces: e.target.value })}
                  className="input font-mono tabular-nums"
                />
              </Field>
              {form.kind === 'guest' && (
                <Field label="Valor total (R$)">
                  <input
                    type="number" min="0" step="0.01"
                    value={form.totalAmount}
                    onChange={e => setForm({ ...form, totalAmount: e.target.value })}
                    className="input font-mono tabular-nums"
                  />
                </Field>
              )}
            </div>

            {form.kind === 'guest' && parseFloat(form.totalAmount) > 0 && (
              <label className="flex items-center gap-2.5 text-sm text-ink-700 pt-4 border-t border-bone-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.chargeToFolio}
                  onChange={e => setForm({ ...form, chargeToFolio: e.target.checked })}
                  className="h-4 w-4 rounded border-bone-400 accent-sage-500"
                />
                Cobrar no folio do hóspede ao entregar
              </label>
            )}

            <Field label="Notas">
              <textarea
                value={form.notes}
                onChange={e => setForm({ ...form, notes: e.target.value })}
                className="input min-h-[60px] resize-none"
                placeholder="Detalhes do pedido"
              />
            </Field>

            <div className="flex justify-end gap-2 pt-4 border-t border-bone-200">
              <button onClick={() => setShowForm(false)} className="cc-btn-ghost">Cancelar</button>
              <button onClick={create} disabled={busy} className="cc-btn-primary">
                <Save size={14} strokeWidth={1.5} />
                {busy ? 'Salvando…' : 'Criar'}
              </button>
            </div>
          </div>
        )}

        {/* Kanban */}
        {loading && orders.length === 0 ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3" aria-busy="true">
            {KANBAN_STATUSES.map(s => (
              <div key={s} className="glass p-3 min-h-[400px] space-y-2">
                <div className="h-4 w-20 rounded-full bg-bone-100 skeleton-shimmer mb-4" />
                {[0, 1].map(i => <div key={i} className="h-24 rounded-[14px] bg-bone-100 skeleton-shimmer" />)}
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            {KANBAN_STATUSES.map(status => {
              const cards = filtered.filter(o => o.status === status)
              return (
                <div key={status} className="glass flex flex-col min-h-[400px]">
                  <div className="px-3.5 pt-3.5 pb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={cn('h-2 w-2 rounded-full flex-shrink-0', STATUS_DOT[status])} />
                      <h3 className="kicker !text-mh-ink-primary truncate">{STATUS_LABEL[status]}</h3>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-ink-400">{cards.length}</span>
                  </div>
                  <div className="mx-3.5 cc-rule" />
                  <div className="p-2 space-y-2 flex-1">
                    {cards.length === 0 ? (
                      <div className="rounded-[14px] border border-dashed border-bone-300 py-8 text-center">
                        <p className="mono-label !text-[10px]">Vazio</p>
                      </div>
                    ) : (
                      cards.map(o => {
                        const room = rooms.find(r => r.id === o.roomId)
                        const Icon = KIND_LABEL[o.kind].icon
                        const nextStatus = KANBAN_STATUSES[KANBAN_STATUSES.indexOf(status) + 1]
                        return (
                          <motion.div
                            key={o.id}
                            layout={lite ? false : 'position'}
                            layoutId={lite ? undefined : `laundry-${o.id}`}
                            transition={{ type: 'spring', stiffness: 380, damping: 34, mass: 0.8 }}
                          >
                            <div className="card-luxury p-3">
                              <div className="flex items-center gap-1.5 mb-2">
                                <Icon size={12} strokeWidth={1.5} className="text-ink-400" />
                                <span className="mono-label !text-[10px]">
                                  {KIND_LABEL[o.kind].label}
                                </span>
                                {o.laundryVendor === 'outsourced' && (
                                  <span className="ml-auto text-clay-600" title={o.externalVendorName ?? 'Terceirizada'}>
                                    <Truck size={12} strokeWidth={1.5} />
                                  </span>
                                )}
                              </div>
                              <div className="flex items-baseline gap-1.5">
                                <span className="font-display text-[22px] leading-none text-ink-700 tabular-nums">{o.totalPieces}</span>
                                <span className="text-[12px] text-ink-400">{o.totalPieces === 1 ? 'peça' : 'peças'}</span>
                              </div>
                              {room && (
                                <div className="text-[11px] text-ink-500 mt-1.5">Quarto <span className="font-mono tabular-nums">{room.number}</span></div>
                              )}
                              {o.kind === 'guest' && o.totalAmount > 0 && (
                                <div className="text-[11px] text-clay-600 font-mono tabular-nums mt-1">
                                  R$ {o.totalAmount.toFixed(2)}{o.chargeToFolio && ' · folio'}
                                </div>
                              )}
                              <div className="mono-label !text-[10px] mt-1.5 tabular-nums">
                                {new Date(o.requestedAt).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                              </div>
                              {nextStatus && (
                                <div className="flex items-center gap-1 pt-2.5 mt-2.5 border-t border-bone-200">
                                  <button
                                    onClick={() => advance(o, nextStatus)}
                                    className="flex-1 inline-flex items-center justify-center gap-1 text-[11px] font-medium text-ink-700 px-2 py-1.5 rounded-full tap-press transition-colors duration-mh-fast ease-mh hover:bg-sage-500/[0.08] hover:text-mh-brand"
                                  >
                                    {STATUS_LABEL[nextStatus]}
                                    <ArrowRight size={12} strokeWidth={1.5} />
                                  </button>
                                  <button
                                    onClick={() => cancel(o)}
                                    aria-label="Cancelar ordem"
                                    title="Cancelar ordem"
                                    className="p-1.5 rounded-full text-ink-300 tap-press transition-colors duration-mh-fast ease-mh hover:text-mh-alert-critical hover:bg-alert-soft/10"
                                  >
                                    <X size={12} strokeWidth={1.5} />
                                  </button>
                                </div>
                              )}
                            </div>
                          </motion.div>
                        )
                      })
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      <ConfirmHost />
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="cc-label">{label}</label>
      {children}
      {hint && <p className="mono-label !normal-case !tracking-normal mt-1.5">{hint}</p>}
    </div>
  )
}
