'use client'

/**
 * Inventário · estoque do hotel.
 * Refatorado: useData() mock → supabase.from('inventory_items').
 *
 * Visual (Design System v3): KPIs com CountUp, filtros em pílula de
 * vidro, tabela com cabeçalho fosco e régua de nível por item.
 */
import { useCallback, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Plus, Minus, Package, X, PackageX, AlertTriangle } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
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

const CHIP = 'inline-flex items-center gap-1.5 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap'
const EASE = [0.2, 0.8, 0.2, 1] as const

export default function InventoryPage() {
  const { currentProperty } = useProperty()
  const { tt } = useTheme()
  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion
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
  const outCount = items.filter(i => i.status === 'out_of_stock').length

  const filters = [
    { id: 'all' as const,      label: 'Todos',         count: items.length as number | null },
    { id: 'low' as const,      label: 'Repor',         count: lowCount as number | null, alert: true },
    { id: 'category' as const, label: 'Por categoria', count: null },
  ]

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.inventory', 'Inventário')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <p className="kicker mb-2">Suprimentos · Estoque</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
              Inventário
            </h1>
            <p className="mono-label mt-2.5 tabular-nums">
              {items.length} {items.length === 1 ? 'item' : 'itens'} cadastrados
              {lowCount > 0 && (
                <> · <span className="text-clay-600">{lowCount} {lowCount === 1 ? 'precisa' : 'precisam'} repor</span></>
              )}
            </p>
          </div>
          {!showForm && (
            <button onClick={() => setShowForm(true)} className="cc-btn-primary">
              <Plus size={15} strokeWidth={1.5} />Novo item
            </button>
          )}
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Kpi icon={<Package size={14} strokeWidth={1.5} />} label="Itens" value={items.length} tone="text-ink-400" />
          <Kpi icon={<AlertTriangle size={14} strokeWidth={1.5} />} label="Abaixo do mínimo" value={lowCount - outCount} tone="text-clay-600" />
          <Kpi icon={<PackageX size={14} strokeWidth={1.5} />} label="Esgotados" value={outCount} tone="text-status-alert-text" />
        </div>

        {/* Filtros */}
        <div className="flex flex-wrap gap-2 items-center">
          <div role="tablist" aria-label="Filtrar estoque"
            className="glass-subtle rounded-full p-1 inline-flex items-center gap-0.5 max-w-full overflow-x-auto">
            {filters.map(f => {
              const active = filter === f.id
              return (
                <button
                  key={f.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(f.id)}
                  className={cn(
                    'relative inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs rounded-full whitespace-nowrap',
                    'transition-colors duration-mh-fast ease-mh tap-press',
                    active ? 'text-ink-700 font-medium' : 'text-ink-400 hover:text-mh-ink-primary',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="inventory-filter-pill"
                      aria-hidden
                      className="absolute inset-0 rounded-full mh-nav-pill"
                      transition={lite ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
                    />
                  )}
                  <span className="relative">{f.label}</span>
                  {f.count !== null && (
                    <span className={cn(
                      'relative font-mono text-[10px] tabular-nums px-1.5 py-px rounded-full',
                      f.alert && f.count > 0 ? 'bg-clay-50 text-clay-600' :
                      active ? 'bg-sage-100 text-sage-700' : 'text-ink-300',
                    )}>{f.count}</span>
                  )}
                </button>
              )
            })}
          </div>
          {filter === 'category' && (
            <select value={catFilter} onChange={e => setCatFilter(e.target.value)}
              className="input !w-auto !rounded-full !py-2 !text-xs animate-scale-in" aria-label="Categoria">
              {CATEGORIES.map(c => <option key={c} value={c}>{CAT_LABELS[c]}</option>)}
            </select>
          )}
        </div>

        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 animate-scale-in">
            <div className="flex items-start justify-between mb-5 gap-3">
              <div>
                <p className="kicker mb-1">Estoque</p>
                <h3 className="font-display text-[22px] leading-tight text-ink-700">Novo item</h3>
              </div>
              <button onClick={() => setShowForm(false)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-4">
              <label className="block">
                <span className="cc-label">Nome</span>
                <input type="text" placeholder="Toalha de banho" autoFocus
                  value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
                  className="input" />
              </label>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <label className="block">
                  <span className="cc-label">Categoria</span>
                  <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}
                    className="input">
                    {CATEGORIES.map(c => <option key={c} value={c}>{CAT_LABELS[c]}</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="cc-label">Qtd atual</span>
                  <input type="number" placeholder="0" value={form.current_quantity}
                    onChange={e => setForm({ ...form, current_quantity: e.target.value })}
                    className="input font-mono tabular-nums" />
                </label>
                <label className="block">
                  <span className="cc-label">Mínimo</span>
                  <input type="number" placeholder="5" value={form.minimum_threshold}
                    onChange={e => setForm({ ...form, minimum_threshold: e.target.value })}
                    className="input font-mono tabular-nums" />
                </label>
                <label className="block">
                  <span className="cc-label">Unidade</span>
                  <input type="text" placeholder="un, pct, kg" value={form.unit}
                    onChange={e => setForm({ ...form, unit: e.target.value })}
                    className="input" />
                </label>
              </div>
              <label className="block">
                <span className="cc-label">Marca preferida (opcional)</span>
                <input type="text" placeholder="Trussardi" value={form.preferred_brand}
                  onChange={e => setForm({ ...form, preferred_brand: e.target.value })}
                  className="input" />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setShowForm(false)} className="cc-btn-ghost">Cancelar</button>
                <button onClick={handleCreate} disabled={busy} className="cc-btn-primary">
                  {busy ? 'Adicionando…' : 'Adicionar'}
                </button>
              </div>
            </div>
          </div>
        )}

        {loading && items.length === 0 ? (
          <div className="card-luxury p-4 space-y-2" aria-busy="true">
            <div className="h-9 rounded-[14px] bg-bone-100 skeleton-shimmer" />
            {[0, 1, 2, 3, 4].map(i => (
              <div key={i} className="h-14 rounded-[14px] bg-bone-100 skeleton-shimmer" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Package size={28} strokeWidth={1.5} />}
              title={filter === 'low' ? 'Estoque em dia.' : items.length === 0 ? 'Nenhum item no estoque.' : 'Nada nesta categoria.'}
              description={items.length === 0 ? 'Cadastre o primeiro item para acompanhar reposições.' : undefined}
              meta={`${items.length} itens cadastrados`}
            />
          </div>
        ) : (
          <div className="card-luxury overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[640px]">
                <thead className="bg-bone-100 border-b border-bone-200">
                  <tr>
                    <th scope="col" className="text-left px-5 py-3 mono-label !text-[10px] font-medium">Item</th>
                    <th scope="col" className="text-left px-3 py-3 mono-label !text-[10px] font-medium">Categoria</th>
                    <th scope="col" className="text-left px-3 py-3 mono-label !text-[10px] font-medium">Nível</th>
                    <th scope="col" className="text-right px-3 py-3 mono-label !text-[10px] font-medium">Mín</th>
                    <th scope="col" className="text-center px-3 py-3 mono-label !text-[10px] font-medium">Status</th>
                    <th scope="col" className="px-5 py-3"><span className="sr-only">Ajustar</span></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(it => {
                    const ref = Math.max(it.minimum_threshold * 2, 1)
                    const level = Math.min(100, Math.round((it.current_quantity / ref) * 100))
                    const out = it.status === 'out_of_stock'
                    const low = it.status === 'low'
                    return (
                      <tr key={it.id} className="border-b border-bone-100 last:border-0">
                        <td className="px-5 py-3.5">
                          <div className="font-medium text-ink-700">{it.name}</div>
                          {it.preferred_brand && <div className="mono-label !text-[10px] mt-0.5">{it.preferred_brand}</div>}
                        </td>
                        <td className="px-3 py-3.5 text-ink-400 text-xs">{CAT_LABELS[it.category] || it.category}</td>
                        <td className="px-3 py-3.5">
                          <div className="flex items-center gap-3 min-w-[160px]">
                            <span className={cn(
                              'font-mono tabular-nums text-[13px] w-16 flex-shrink-0',
                              out ? 'text-status-alert-text' : low ? 'text-clay-600' : 'text-ink-700',
                            )}>
                              {it.current_quantity} {it.unit}
                            </span>
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-bone-200">
                              <motion.div
                                className={cn('h-full rounded-full', out ? 'bg-alert-soft' : low ? 'bg-clay-400' : 'bg-sage-400')}
                                initial={lite ? false : { width: 0 }}
                                animate={{ width: `${level}%` }}
                                transition={{ duration: lite ? 0 : 0.6, ease: EASE }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3.5 text-right text-ink-400 text-xs font-mono tabular-nums">{it.minimum_threshold} {it.unit}</td>
                        <td className="px-3 py-3.5 text-center">
                          <span className={cn(CHIP,
                            out ? 'bg-status-alert-soft text-status-alert-text border-status-alert-border' :
                            low ? 'bg-clay-50 text-clay-600 border-clay-200' :
                            'bg-status-ready-soft text-status-ready-text border-status-ready-border')}>
                            {out ? 'Esgotado' : low ? 'Baixo' : 'Em dia'}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button onClick={() => adjustQty(it, -1)} aria-label={`Remover 1 ${it.unit}`}
                              className="w-7 h-7 rounded-full border border-bone-200 text-ink-400 inline-flex items-center justify-center tap-press transition-colors duration-mh-fast ease-mh hover:text-mh-ink-primary hover:border-bone-300 hover:bg-sage-500/[0.06]">
                              <Minus size={13} strokeWidth={1.5} />
                            </button>
                            <button onClick={() => adjustQty(it, 1)} aria-label={`Adicionar 1 ${it.unit}`}
                              className="w-7 h-7 rounded-full border border-bone-200 text-ink-700 inline-flex items-center justify-center tap-press transition-colors duration-mh-fast ease-mh hover:border-sage-300 hover:bg-sage-500/[0.08]">
                              <Plus size={13} strokeWidth={1.5} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Kpi({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone: string }) {
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        <span className={tone}>{icon}</span>
      </div>
      <CountUp value={value} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
    </div>
  )
}
