'use client'

/**
 * Inventário · estoque do hotel.
 * Refatorado: useData() mock → supabase.from('inventory_items').
 */
import { useCallback, useState } from 'react'
import { Plus, Package, X } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

type Item = {
  id: string; name: string; category: string;
  current_quantity: number; minimum_threshold: number; unit: string;
  preferred_brand: string | null;
  last_restocked: string | null;
  status: string;
}

const CATEGORIES = ['amenities', 'cleaning', 'food', 'beverage', 'pool', 'garden', 'office', 'other']
const CAT_LABELS: Record<string, string> = {
  amenities: 'Amenities', cleaning: 'Limpeza', food: 'Alimentos', beverage: 'Bebidas',
  pool: 'Piscina', garden: 'Jardim', office: 'Escritório', other: 'Outro',
}

export default function InventoryPage() {
  const { currentProperty } = useProperty()
  const { tt } = useTheme()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<Item[]>([])
  const [filter, setFilter] = useState<'all' | 'low' | 'category'>('all')
  const [catFilter, setCatFilter] = useState<string>('amenities')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({
    name: '', category: 'amenities', current_quantity: '0',
    minimum_threshold: '5', unit: 'un', preferred_brand: '',
  })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data } = await supabase.from('inventory_items')
        .select('*').eq('property_id', propertyId).order('name')
      setItems((data ?? []) as Item[])
    } finally { setLoading(false) }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  async function handleCreate() {
    if (!form.name.trim()) { toast.error('Nome obrigatório'); return }
    setBusy(true)
    const id = `inv-${Date.now()}`
    const qty = parseInt(form.current_quantity) || 0
    const min = parseInt(form.minimum_threshold) || 0
    const status = qty === 0 ? 'out_of_stock' : qty <= min ? 'low' : 'ok'
    const { error } = await supabase.from('inventory_items').insert({
      id, property_id: propertyId, name: form.name.trim(),
      category: form.category, current_quantity: qty,
      minimum_threshold: min, unit: form.unit,
      preferred_brand: form.preferred_brand.trim() || null, status,
    })
    setBusy(false)
    if (error) { toast.error(error.message); return }
    toast.success('Item adicionado')
    setForm({ name: '', category: 'amenities', current_quantity: '0', minimum_threshold: '5', unit: 'un', preferred_brand: '' })
    setShowForm(false); load()
  }

  async function adjustQty(item: Item, delta: number) {
    const newQty = Math.max(0, item.current_quantity + delta)
    const status = newQty === 0 ? 'out_of_stock' : newQty <= item.minimum_threshold ? 'low' : 'ok'
    const { error } = await supabase.from('inventory_items')
      .update({ current_quantity: newQty, status, last_restocked: delta > 0 ? new Date().toISOString() : item.last_restocked })
      .eq('id', item.id)
    if (error) { toast.error(error.message); return }
    load()
  }

  const filtered = items.filter(i => {
    if (filter === 'low') return i.status !== 'ok'
    if (filter === 'category') return i.category === catFilter
    return true
  })

  const lowCount = items.filter(i => i.status !== 'ok').length

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.inventory', 'Inventário')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div className="flex items-end justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
              Inventário
            </h1>
            <p className="text-sm text-ink-400">
              {items.length} {items.length === 1 ? 'item' : 'itens'} cadastrados
              {lowCount > 0 && (
                <> · <span className="text-clay-700">{lowCount} {lowCount === 1 ? 'precisa' : 'precisam'} repor</span></>
              )}
            </p>
          </div>
          <button onClick={() => setShowForm(true)}
            className="px-4 py-2 text-sm bg-clay-400 hover:bg-clay-500 text-white rounded-full inline-flex items-center gap-1.5">
            <Plus size={14} strokeWidth={1.5} />Novo item
          </button>
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          <div className="flex gap-1 p-1 bg-bone-100 rounded-full text-xs">
            <button onClick={() => setFilter('all')}
              className={cn('px-3 py-1.5 rounded-full', filter === 'all' ? 'bg-white shadow-sm text-ink-700' : 'text-ink-500')}>
              Todos ({items.length})
            </button>
            <button onClick={() => setFilter('low')}
              className={cn('px-3 py-1.5 rounded-full', filter === 'low' ? 'bg-white shadow-sm text-clay-700' : 'text-ink-500')}>
              Repor ({lowCount})
            </button>
            <button onClick={() => setFilter('category')}
              className={cn('px-3 py-1.5 rounded-full', filter === 'category' ? 'bg-white shadow-sm text-ink-700' : 'text-ink-500')}>
              Por categoria
            </button>
          </div>
          {filter === 'category' && (
            <select value={catFilter} onChange={e => setCatFilter(e.target.value)}
              className="px-3 py-1.5 rounded-full bg-bone-100 text-xs">
              {CATEGORIES.map(c => <option key={c} value={c}>{CAT_LABELS[c]}</option>)}
            </select>
          )}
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
              <input type="text" placeholder="Nome do item · ex: Toalha de banho"
                value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm">
                  {CATEGORIES.map(c => <option key={c} value={c}>{CAT_LABELS[c]}</option>)}
                </select>
                <input type="number" placeholder="Qtd atual" value={form.current_quantity}
                  onChange={e => setForm({ ...form, current_quantity: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                <input type="number" placeholder="Mínimo" value={form.minimum_threshold}
                  onChange={e => setForm({ ...form, minimum_threshold: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
                <input type="text" placeholder="Unidade · un, pct, kg" value={form.unit}
                  onChange={e => setForm({ ...form, unit: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-bone-50 border border-bone-200 text-sm" />
              </div>
              <input type="text" placeholder="Marca preferida (opc)" value={form.preferred_brand}
                onChange={e => setForm({ ...form, preferred_brand: e.target.value })}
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
          <div className="card-luxury p-10 text-center text-sm text-ink-400">Nenhum item.</div>
        ) : (
          <div className="card-luxury overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-bone-50 border-b border-bone-200">
                <tr>
                  <th className="text-left px-4 py-2 text-[11px] uppercase tracking-wider text-ink-400">Item</th>
                  <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Categoria</th>
                  <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Atual</th>
                  <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Mín</th>
                  <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-ink-400">Status</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(it => (
                  <tr key={it.id} className="border-b border-bone-100 last:border-0 hover:bg-bone-50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-ink-700">{it.name}</div>
                      {it.preferred_brand && <div className="text-[10px] text-ink-400">{it.preferred_brand}</div>}
                    </td>
                    <td className="px-3 py-3 text-ink-500 text-xs">{CAT_LABELS[it.category] || it.category}</td>
                    <td className="px-3 py-3 text-center">
                      <span className={cn('font-medium', it.status === 'out_of_stock' ? 'text-clay-700' : it.status === 'low' ? 'text-clay-500' : 'text-ink-700')}>
                        {it.current_quantity} {it.unit}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-center text-ink-500 text-xs">{it.minimum_threshold} {it.unit}</td>
                    <td className="px-3 py-3 text-center">
                      <span className={cn('inline-block text-[10px] px-2 py-0.5 rounded-full',
                        it.status === 'out_of_stock' ? 'bg-clay-100 text-clay-700' :
                        it.status === 'low' ? 'bg-clay-50 text-clay-600' :
                        'bg-sage-50 text-sage-700')}>
                        {it.status === 'out_of_stock' ? 'Esgotado' : it.status === 'low' ? 'Baixo' : 'OK'}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button onClick={() => adjustQty(it, -1)}
                          className="w-6 h-6 rounded text-ink-400 hover:bg-bone-100">−</button>
                        <button onClick={() => adjustQty(it, 1)}
                          className="w-6 h-6 rounded text-ink-700 hover:bg-bone-100">+</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
