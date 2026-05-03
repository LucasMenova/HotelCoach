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
 * Sprint 14 · DOMUS pattern liquid glass kanban
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, X, Save, ArrowRight, User, Sparkles, Bed, Truck } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { laundryOrderMapper, roomMapper } from '@/lib/db-mappers'
import type { LaundryOrder, LaundryStatus, LaundryKind, Room } from '@/lib/types'
import { cn } from '@/lib/utils'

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
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [orders, setOrders] = useState<LaundryOrder[]>([])
  const [rooms, setRooms] = useState<Room[]>([])
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)
  const [kindFilter, setKindFilter] = useState<'all' | LaundryKind>('all')

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const [ordersRes, roomsRes] = await Promise.all([
      supabase.from('laundry_orders').select('*').eq('property_id', propertyId).order('requested_at', { ascending: false }),
      supabase.from('rooms').select('*').eq('property_id', propertyId).eq('active', true).order('number'),
    ])
    setOrders((ordersRes.data ?? []).map(laundryOrderMapper.fromDb))
    setRooms((roomsRes.data ?? []).map(roomMapper.fromDb))
    setLoading(false)
  }, [propertyId, authLoading, currentUser])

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
    if (!confirm('Cancelar esta ordem?')) return
    await advance(order, 'cancelled')
  }

  const filtered = kindFilter === 'all' ? orders : orders.filter(o => o.kind === kindFilter)

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Lavanderia" />
      <div className="mx-auto max-w-[1600px] px-6 md:px-10 py-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Lavanderia</h1>
            <p className="text-sm text-ink-500 mt-1">
              {orders.length} {orders.length === 1 ? 'ordem' : 'ordens'} · arraste pelos status do kanban
            </p>
          </div>
          <button onClick={() => setShowForm(true)} className="cc-btn-primary">
            <Plus size={16} strokeWidth={1.5} />
            Nova ordem
          </button>
        </div>

        {/* Filtro tipo */}
        <div className="card-glass p-1 inline-flex gap-1">
          {(['all', 'guest', 'linen', 'towel'] as const).map(k => (
            <button
              key={k}
              onClick={() => setKindFilter(k)}
              className={cn(
                'px-3 py-1 rounded-full text-xs whitespace-nowrap transition',
                kindFilter === k ? 'bg-ink-700 text-bone-50' : 'text-ink-500 hover:bg-bone-100/60',
              )}
            >
              {k === 'all' ? `Todos · ${orders.length}` : `${KIND_LABEL[k].label} · ${orders.filter(o => o.kind === k).length}`}
            </button>
          ))}
        </div>

        {/* Form criar */}
        {showForm && (
          <div className="card-glass p-6 space-y-4 ring-1 ring-clay-300/50">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl text-ink-700">Nova ordem</h3>
              <button onClick={() => { setShowForm(false); setForm(emptyForm) }} className="text-ink-500">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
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
                  <option value="">— sem quarto —</option>
                  {rooms.map(r => <option key={r.id} value={r.id}>#{r.number}</option>)}
                </select>
              </Field>
              <Field label="Vendor">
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
                  className="input"
                />
              </Field>
              {form.kind === 'guest' && (
                <Field label="Valor total (R$)">
                  <input
                    type="number" min="0" step="0.01"
                    value={form.totalAmount}
                    onChange={e => setForm({ ...form, totalAmount: e.target.value })}
                    className="input"
                  />
                </Field>
              )}
            </div>

            {form.kind === 'guest' && parseFloat(form.totalAmount) > 0 && (
              <label className="flex items-center gap-2 text-sm text-ink-700 pt-3 border-t border-bone-300/40">
                <input
                  type="checkbox"
                  checked={form.chargeToFolio}
                  onChange={e => setForm({ ...form, chargeToFolio: e.target.checked })}
                  className="rounded border-bone-400"
                />
                Cobrar no folio do hóspede ao entregar
              </label>
            )}

            <Field label="Notas">
              <textarea
                value={form.notes}
                onChange={e => setForm({ ...form, notes: e.target.value })}
                className="input min-h-[60px]"
                placeholder="Detalhes específicos do pedido"
              />
            </Field>

            <div className="flex justify-end gap-2 pt-3 border-t border-bone-300/40">
              <button onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-ink-500">Cancelar</button>
              <button onClick={create} disabled={busy} className="cc-btn-primary disabled:opacity-50">
                <Save size={14} strokeWidth={1.5} />
                {busy ? 'Salvando…' : 'Criar'}
              </button>
            </div>
          </div>
        )}

        {/* Kanban */}
        {loading ? (
          <div className="card-glass p-12 text-center text-sm text-ink-500">Carregando…</div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            {KANBAN_STATUSES.map(status => {
              const cards = filtered.filter(o => o.status === status)
              return (
                <div key={status} className="card-glass p-3 min-h-[400px]">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-medium text-ink-700">{STATUS_LABEL[status]}</h3>
                    <span className="text-[10px] text-ink-500 bg-bone-200/60 px-1.5 py-0.5 rounded font-mono">
                      {cards.length}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {cards.length === 0 ? (
                      <div className="text-[11px] text-ink-400 text-center py-6 italic">
                        vazio
                      </div>
                    ) : (
                      cards.map(o => {
                        const room = rooms.find(r => r.id === o.roomId)
                        const Icon = KIND_LABEL[o.kind].icon
                        const nextStatus = KANBAN_STATUSES[KANBAN_STATUSES.indexOf(status) + 1]
                        return (
                          <div key={o.id} className="bg-bone-50/70 border border-bone-300/60 rounded-lg p-2.5 backdrop-blur-sm">
                            <div className="flex items-center gap-1.5 mb-1.5">
                              <Icon size={11} strokeWidth={1.5} className="text-ink-500" />
                              <span className="text-[10px] uppercase tracking-wide text-ink-500">
                                {KIND_LABEL[o.kind].label}
                              </span>
                              {o.laundryVendor === 'outsourced' && (
                                <Truck size={10} strokeWidth={1.5} className="text-clay-600" />
                              )}
                            </div>
                            <div className="text-sm text-ink-700 font-medium mb-1">
                              {o.totalPieces} {o.totalPieces === 1 ? 'peça' : 'peças'}
                            </div>
                            {room && (
                              <div className="text-[11px] text-ink-500 mb-1">Quarto #{room.number}</div>
                            )}
                            {o.kind === 'guest' && o.totalAmount > 0 && (
                              <div className="text-[11px] text-clay-700 font-mono tabular-nums mb-1">
                                R$ {o.totalAmount.toFixed(2)}{o.chargeToFolio && ' · folio'}
                              </div>
                            )}
                            <div className="text-[10px] text-ink-400 mb-2">
                              {new Date(o.requestedAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                            </div>
                            {nextStatus && (
                              <div className="flex items-center gap-1 pt-2 border-t border-bone-300/40">
                                <button
                                  onClick={() => advance(o, nextStatus)}
                                  className="flex-1 inline-flex items-center justify-center gap-1 text-[11px] text-clay-700 hover:text-clay-800 px-2 py-1 rounded hover:bg-clay-100/40"
                                >
                                  <ArrowRight size={10} strokeWidth={1.5} />
                                  {STATUS_LABEL[nextStatus]}
                                </button>
                                <button
                                  onClick={() => cancel(o)}
                                  className="text-[11px] text-status-alert hover:text-status-alert-text px-1.5 py-1 rounded hover:bg-status-alert/10"
                                >
                                  ×
                                </button>
                              </div>
                            )}
                          </div>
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
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-ink-700 mb-1">{label}</label>
      {children}
      {hint && <p className="text-[10px] text-ink-500 mt-1">{hint}</p>}
    </div>
  )
}
