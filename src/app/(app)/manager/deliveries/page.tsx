'use client'

/**
 * Encomendas/recebimentos. Refatorado pra supabase.
 */
import { useCallback, useState } from 'react'
import { Plus, X, Package, Truck, CheckCircle2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Delivery = {
  id: string; tracking_code: string | null; description: string;
  category: string | null; carrier: string | null; status: string;
  ordered_at: string; estimated_arrival: string | null; arrived_at: string | null;
  recipient_name: string | null; supplier: string | null; storage_location: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  ordered: 'Pedido feito', shipped: 'Em transporte', in_transit: 'A caminho',
  delivered: 'Entregue', received: 'Recebido', returned: 'Devolvido',
}

export default function DeliveriesPage() {
  const { currentProperty } = useProperty()
  const { tt } = useTheme()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [deliveries, setDeliveries] = useState<Delivery[]>([])
  const [filter, setFilter] = useState<'pending' | 'all' | 'received'>('pending')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({
    description: '', tracking_code: '', carrier: '', supplier: '',
    estimated_arrival: '', recipient_name: '',
  })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data } = await supabase.from('deliveries')
        .select('*').eq('property_id', propertyId).order('ordered_at', { ascending: false })
      setDeliveries((data ?? []) as Delivery[])
    } finally { setLoading(false) }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  async function handleCreate() {
    if (!form.description.trim()) { toast.error('Descrição obrigatória'); return }
    setBusy(true)
    const id = `del-${Date.now()}`
    const { error } = await supabase.from('deliveries').insert({
      id, property_id: propertyId, description: form.description.trim(),
      tracking_code: form.tracking_code.trim() || null,
      carrier: form.carrier.trim() || null, supplier: form.supplier.trim() || null,
      estimated_arrival: form.estimated_arrival || null,
      recipient_name: form.recipient_name.trim() || null,
      status: 'ordered',
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Encomenda registrada')
    setForm({ description: '', tracking_code: '', carrier: '', supplier: '', estimated_arrival: '', recipient_name: '' })
    setShowForm(false); load()
  }

  async function markReceived(id: string) {
    const { error } = await supabase.from('deliveries')
      .update({ status: 'received', arrived_at: new Date().toISOString() }).eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Marcado como recebido'); load()
  }

  const filtered = deliveries.filter(d => {
    if (filter === 'pending') return !['delivered', 'received', 'returned'].includes(d.status)
    if (filter === 'received') return ['delivered', 'received'].includes(d.status)
    return true
  })

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.deliveries', 'Encomendas')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Encomendas
            </h1>
            <p className="text-sm text-ink-400">
              {deliveries.length} {deliveries.length === 1 ? 'encomenda' : 'encomendas'}
            </p>
          </div>
          <button onClick={() => setShowForm(true)}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full inline-flex items-center gap-1.5">
            <Plus size={14} strokeWidth={1.5} />Nova encomenda
          </button>
        </div>

        <div className="flex gap-1 p-1 bg-bone-100 rounded-full text-xs w-max">
          {[
            { id: 'pending' as const, label: 'Pendentes' },
            { id: 'received' as const, label: 'Recebidas' },
            { id: 'all' as const, label: 'Todas' },
          ].map(f => (
            <button key={f.id} onClick={() => setFilter(f.id)}
              className={cn('px-3 py-1.5 rounded-full', filter === f.id ? 'bg-white shadow-sm text-ink-700' : 'text-ink-500')}>
              {f.label}
            </button>
          ))}
        </div>

        {showForm && (
          <div className="card-luxury p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-base text-ink-700">Nova encomenda</h3>
              <button onClick={() => setShowForm(false)} className="text-ink-400 hover:text-ink-700">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-3">
              <input type="text" placeholder="Descrição · ex: Toalhas brancas 50un"
                value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              <div className="grid grid-cols-2 gap-3">
                <input type="text" placeholder="Tracking" value={form.tracking_code}
                  onChange={e => setForm({ ...form, tracking_code: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                <input type="text" placeholder="Transportadora" value={form.carrier}
                  onChange={e => setForm({ ...form, carrier: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                <input type="text" placeholder="Fornecedor" value={form.supplier}
                  onChange={e => setForm({ ...form, supplier: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                <input type="date" placeholder="Previsão" value={form.estimated_arrival}
                  onChange={e => setForm({ ...form, estimated_arrival: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">Cancelar</button>
                <button onClick={handleCreate} disabled={busy}
                  className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50">
                  {busy ? 'Salvando…' : 'Registrar'}
                </button>
              </div>
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury p-10 text-center">
            <Package size={32} strokeWidth={1.5} className="mx-auto mb-3 text-ink-300" />
            <p className="text-sm text-ink-400">Nenhuma encomenda neste filtro.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map(d => (
              <div key={d.id} className="card-luxury p-4 flex items-center gap-4">
                <div className="w-10 h-10 rounded-full bg-bone-100 flex items-center justify-center shrink-0">
                  <Truck size={18} strokeWidth={1.5} className="text-ink-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-ink-700">{d.description}</div>
                  <div className="text-[11px] text-ink-500 flex items-center gap-3 mt-1 flex-wrap">
                    {d.tracking_code && <span className="font-mono">{d.tracking_code}</span>}
                    {d.carrier && <span>· {d.carrier}</span>}
                    {d.supplier && <span>· {d.supplier}</span>}
                  </div>
                  {d.estimated_arrival && (
                    <div className="text-[11px] text-ink-400 mt-0.5">
                      Previsão: {new Date(d.estimated_arrival).toLocaleDateString(getBcpLocaleNow())}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={cn('text-[10px] px-2 py-0.5 rounded-full',
                    d.status === 'received' || d.status === 'delivered' ? 'bg-sage-50 text-sage-700' :
                    d.status === 'in_transit' || d.status === 'shipped' ? 'bg-clay-50 text-clay-700' :
                    'bg-bone-100 text-ink-500')}>
                    {STATUS_LABELS[d.status] || d.status}
                  </span>
                  {!['delivered', 'received', 'returned'].includes(d.status) && (
                    <button onClick={() => markReceived(d.id)}
                      className="text-[11px] px-2 py-1 rounded bg-sage-50 text-sage-700 hover:bg-sage-100 inline-flex items-center gap-1">
                      <CheckCircle2 size={11} strokeWidth={1.5} />Recebi
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
