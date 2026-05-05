'use client'

/**
 * Lista de compras. Refatorado pra supabase.
 */
import { useCallback, useState } from 'react'
import { Plus, X, ShoppingCart, CheckCircle2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Item = {
  id: string; name: string; quantity: number; unit: string | null;
  store: string | null; purchased: boolean; price: number | null;
  category: string | null; created_at: string;
}

function fmtBRL(v: number) {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

export default function ShoppingPage() {
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<Item[]>([])
  const [filter, setFilter] = useState<'pending' | 'all' | 'purchased'>('pending')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ name: '', quantity: '1', unit: 'un', store: '', category: '' })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data } = await supabase.from('shopping_items')
        .select('*').eq('property_id', propertyId).order('created_at', { ascending: false })
      setItems((data ?? []) as Item[])
    } finally { setLoading(false) }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  async function handleCreate() {
    if (!form.name.trim()) { toast.error('Nome obrigatório'); return }
    setBusy(true)
    const id = `shop-${Date.now()}`
    const { error } = await supabase.from('shopping_items').insert({
      id, property_id: propertyId, name: form.name.trim(),
      quantity: parseInt(form.quantity) || 1, unit: form.unit || null,
      store: form.store.trim() || null, category: form.category.trim() || null,
      purchased: false,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Item adicionado à lista')
    setForm({ name: '', quantity: '1', unit: 'un', store: '', category: '' })
    setShowForm(false); load()
  }

  async function togglePurchased(item: Item) {
    const { error } = await supabase.from('shopping_items')
      .update({ purchased: !item.purchased }).eq('id', item.id)
    if (error) { toast.error(error.message); return }
    load()
  }

  const filtered = items.filter(i => {
    if (filter === 'pending') return !i.purchased
    if (filter === 'purchased') return i.purchased
    return true
  })

  const pendingCount = items.filter(i => !i.purchased).length
  const totalSpent = items.filter(i => i.purchased).reduce((s, i) => s + Number(i.price || 0), 0)

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Lista de compras" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Lista de compras
            </h1>
            <p className="text-sm text-ink-400">
              {pendingCount} {pendingCount === 1 ? 'item pendente' : 'itens pendentes'}
              {totalSpent > 0 && <> · gasto: {fmtBRL(totalSpent)}</>}
            </p>
          </div>
          <button onClick={() => setShowForm(true)}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full inline-flex items-center gap-1.5">
            <Plus size={14} strokeWidth={1.5} />Adicionar
          </button>
        </div>

        <div className="flex gap-1 p-1 bg-bone-100 rounded-full text-xs w-max">
          {[
            { id: 'pending' as const, label: `Pendentes (${pendingCount})` },
            { id: 'purchased' as const, label: `Comprados (${items.length - pendingCount})` },
            { id: 'all' as const, label: `Todos (${items.length})` },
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
              <h3 className="font-display text-base text-ink-700">Novo item</h3>
              <button onClick={() => setShowForm(false)} className="text-ink-400 hover:text-ink-700">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-3">
              <input type="text" placeholder="Nome do item"
                value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              <div className="grid grid-cols-3 gap-3">
                <input type="number" placeholder="Qtd" value={form.quantity}
                  onChange={e => setForm({ ...form, quantity: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                <input type="text" placeholder="Unidade" value={form.unit}
                  onChange={e => setForm({ ...form, unit: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                <input type="text" placeholder="Categoria" value={form.category}
                  onChange={e => setForm({ ...form, category: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              </div>
              <input type="text" placeholder="Loja preferida (opc)" value={form.store}
                onChange={e => setForm({ ...form, store: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">Cancelar</button>
                <button onClick={handleCreate} disabled={busy}
                  className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full disabled:opacity-50">
                  {busy ? 'Adicionando…' : 'Adicionar'}
                </button>
              </div>
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury p-10 text-center">
            <ShoppingCart size={32} strokeWidth={1.5} className="mx-auto mb-3 text-ink-300" />
            <p className="text-sm text-ink-400">
              {filter === 'pending' ? 'Sem pendências · tudo comprado' :
               filter === 'purchased' ? 'Nada comprado ainda' : 'Lista vazia'}
            </p>
          </div>
        ) : (
          <div className="card-luxury divide-y divide-bone-100">
            {filtered.map(it => (
              <div key={it.id} className={cn('p-4 flex items-center gap-3', it.purchased && 'opacity-50')}>
                <button onClick={() => togglePurchased(it)}
                  className={cn('w-6 h-6 rounded-full border-2 flex items-center justify-center transition-colors',
                    it.purchased ? 'border-sage-500 bg-sage-500 text-white' : 'border-bone-300 hover:border-sage-300')}>
                  {it.purchased && <CheckCircle2 size={14} strokeWidth={1.5} />}
                </button>
                <div className="flex-1 min-w-0">
                  <div className={cn('font-medium', it.purchased ? 'line-through text-ink-400' : 'text-ink-700')}>
                    {it.name}
                  </div>
                  <div className="text-[11px] text-ink-400 flex items-center gap-2 mt-0.5">
                    <span>{it.quantity} {it.unit || 'un'}</span>
                    {it.store && <span>· {it.store}</span>}
                    {it.category && <span>· {it.category}</span>}
                    {it.price && <span className="font-medium text-ink-700">· {fmtBRL(Number(it.price))}</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
