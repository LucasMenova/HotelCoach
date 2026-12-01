'use client'

/**
 * Lista de compras. Refatorado pra supabase.
 *
 * Visual (Design System v3): KPIs com CountUp, filtros em pílula de
 * vidro, check animado (traço desenhado) ao marcar como comprado.
 */
import { useCallback, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Plus, X, ShoppingCart, Store, Tag } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Item = {
  id: string; name: string; quantity: number; unit: string | null;
  store: string | null; purchased: boolean; price: number | null;
  category: string | null; created_at: string;
}

const EASE = [0.2, 0.8, 0.2, 1] as const

function fmtBRL(v: number) {
  return Number(v || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

export default function ShoppingPage() {
  const { currentProperty } = useProperty()
  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion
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

  const filters = [
    { id: 'pending' as const,   label: 'Pendentes', count: pendingCount },
    { id: 'purchased' as const, label: 'Comprados', count: items.length - pendingCount },
    { id: 'all' as const,       label: 'Todos',     count: items.length },
  ]

  return (
    <div className="page-enter min-h-screen">
      <Header title="Lista de compras" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <p className="kicker mb-2">Suprimentos · Compras</p>
            <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
              Lista de compras
            </h1>
            <p className="mono-label mt-2.5 tabular-nums">
              {pendingCount} {pendingCount === 1 ? 'item pendente' : 'itens pendentes'}
              {totalSpent > 0 && <> · gasto {fmtBRL(totalSpent)}</>}
            </p>
          </div>
          {!showForm && (
            <button onClick={() => setShowForm(true)} className="cc-btn-primary">
              <Plus size={15} strokeWidth={1.5} />Adicionar
            </button>
          )}
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="card-luxury p-4">
            <span className="kicker">Pendentes</span>
            <CountUp value={pendingCount} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
          </div>
          <div className="card-luxury p-4">
            <span className="kicker">Comprados</span>
            <CountUp value={items.length - pendingCount} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
          </div>
          <div className="card-luxury p-4">
            <span className="kicker">Gasto</span>
            <CountUp value={totalSpent} format={fmtBRL} className="block mt-3 font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
          </div>
        </div>

        {/* Filtros */}
        <div role="tablist" aria-label="Filtrar lista"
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
                    layoutId="shopping-filter-pill"
                    aria-hidden
                    className="absolute inset-0 rounded-full mh-nav-pill"
                    transition={lite ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
                  />
                )}
                <span className="relative">{f.label}</span>
                <span className={cn(
                  'relative font-mono text-[10px] tabular-nums px-1.5 py-px rounded-full',
                  active ? 'bg-sage-100 text-sage-700' : 'text-ink-300',
                )}>{f.count}</span>
              </button>
            )
          })}
        </div>

        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 animate-scale-in">
            <div className="flex items-start justify-between mb-5 gap-3">
              <div>
                <p className="kicker mb-1">Compras</p>
                <h3 className="font-display text-[22px] leading-tight text-ink-700">Novo item</h3>
              </div>
              <button onClick={() => setShowForm(false)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-4">
              <label className="block">
                <span className="cc-label">Nome</span>
                <input type="text" placeholder="Café em grãos" autoFocus
                  value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
                  className="input" />
              </label>
              <div className="grid grid-cols-3 gap-3">
                <label className="block">
                  <span className="cc-label">Qtd</span>
                  <input type="number" placeholder="1" value={form.quantity}
                    onChange={e => setForm({ ...form, quantity: e.target.value })}
                    className="input font-mono tabular-nums" />
                </label>
                <label className="block">
                  <span className="cc-label">Unidade</span>
                  <input type="text" placeholder="un" value={form.unit}
                    onChange={e => setForm({ ...form, unit: e.target.value })}
                    className="input" />
                </label>
                <label className="block">
                  <span className="cc-label">Categoria</span>
                  <input type="text" placeholder="Café da manhã" value={form.category}
                    onChange={e => setForm({ ...form, category: e.target.value })}
                    className="input" />
                </label>
              </div>
              <label className="block">
                <span className="cc-label">Loja preferida (opcional)</span>
                <input type="text" placeholder="Atacadão" value={form.store}
                  onChange={e => setForm({ ...form, store: e.target.value })}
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
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-14 rounded-[14px] bg-bone-100 skeleton-shimmer" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<ShoppingCart size={28} strokeWidth={1.5} />}
              title={filter === 'pending' ? 'Tudo comprado.' :
                filter === 'purchased' ? 'Nada comprado ainda.' : 'Lista vazia.'}
              meta={`${items.length} itens na lista`}
            />
          </div>
        ) : (
          <div className="card-luxury divide-y divide-bone-100 overflow-hidden stagger-in">
            {filtered.map(it => (
              <div key={it.id} className={cn(
                'px-4 md:px-5 py-4 flex items-center gap-3.5 transition-opacity duration-mh-base ease-mh',
                it.purchased && 'opacity-60',
              )}>
                <button
                  onClick={() => togglePurchased(it)}
                  aria-pressed={it.purchased}
                  aria-label={it.purchased ? `Desmarcar ${it.name}` : `Marcar ${it.name} como comprado`}
                  className={cn(
                    'group relative flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border tap-press',
                    'transition-[background-color,border-color,box-shadow] duration-mh-base ease-mh',
                    it.purchased
                      ? 'bg-sage-500 border-sage-500 text-bone-50 shadow-[0_0_0_4px_rgba(31,92,94,0.12)]'
                      : 'border-ink-200 hover:border-sage-400',
                  )}
                >
                  <AnimatePresence initial={false}>
                    {it.purchased && (
                      <motion.svg
                        key="check"
                        viewBox="0 0 24 24"
                        width="15"
                        height="15"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        initial={lite ? false : { scale: 0.5, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.5, opacity: 0 }}
                        transition={{ type: 'spring', stiffness: 520, damping: 26 }}
                        aria-hidden
                      >
                        <motion.path
                          d="M5 12.5l4.5 4.5L19 7.5"
                          initial={lite ? false : { pathLength: 0 }}
                          animate={{ pathLength: 1 }}
                          transition={{ duration: 0.35, ease: EASE, delay: 0.05 }}
                        />
                      </motion.svg>
                    )}
                  </AnimatePresence>
                </button>
                <div className="flex-1 min-w-0">
                  <div className={cn(
                    'font-medium transition-colors duration-mh-base ease-mh',
                    it.purchased ? 'line-through decoration-ink-200 text-ink-400' : 'text-ink-700',
                  )}>
                    {it.name}
                  </div>
                  <div className="text-[11px] text-ink-400 flex items-center gap-3 mt-1 flex-wrap">
                    <span className="font-mono tabular-nums">{it.quantity} {it.unit || 'un'}</span>
                    {it.store && (
                      <span className="inline-flex items-center gap-1">
                        <Store size={12} strokeWidth={1.5} />{it.store}
                      </span>
                    )}
                    {it.category && (
                      <span className="inline-flex items-center gap-1">
                        <Tag size={12} strokeWidth={1.5} />{it.category}
                      </span>
                    )}
                  </div>
                </div>
                {it.price ? (
                  <span className="font-mono text-[13px] tabular-nums text-ink-700 flex-shrink-0">
                    {fmtBRL(Number(it.price))}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
