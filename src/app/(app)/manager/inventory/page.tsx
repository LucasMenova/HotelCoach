'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { getCategoryLabel } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { Package, AlertTriangle, Plus, Search, UtensilsCrossed, GlassWater, Sparkles, Bath, Waves, Flower2, X } from 'lucide-react'
import toast from 'react-hot-toast'

type CategoryFilter = 'all' | 'food' | 'beverage' | 'cleaning' | 'amenities' | 'pool' | 'garden' | 'other'

export default function InventoryPage() {
  const { inventory, addInventoryItem } = useData()
  const { t } = useTheme()
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'ok' | 'low' | 'critical'>('all')
  const [search, setSearch] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ name: '', category: 'other' as CategoryFilter, quantity: '', minimum: '', unit: 'unidade', brand: '' })

  const filtered = inventory.filter(item => {
    if (categoryFilter !== 'all' && item.category !== categoryFilter) return false
    if (statusFilter !== 'all' && item.status !== statusFilter) return false
    if (search && !item.name.toLowerCase().includes(search.toLowerCase())) return false
    return true
  })

  const criticalCount = inventory.filter(i => i.status === 'critical').length
  const lowCount = inventory.filter(i => i.status === 'low').length

  const categories: { id: CategoryFilter; label: string; icon: React.ReactNode }[] = [
    { id: 'all', label: t('all'), icon: <Package size={14} strokeWidth={1.5} /> },
    { id: 'food', label: t('inventory.food'), icon: <UtensilsCrossed size={14} strokeWidth={1.5} /> },
    { id: 'beverage', label: t('inventory.beverage'), icon: <GlassWater size={14} strokeWidth={1.5} /> },
    { id: 'cleaning', label: t('inventory.cleaning'), icon: <Sparkles size={14} strokeWidth={1.5} /> },
    { id: 'amenities', label: t('inventory.amenities'), icon: <Bath size={14} strokeWidth={1.5} /> },
    { id: 'pool', label: t('inventory.pool'), icon: <Waves size={14} strokeWidth={1.5} /> },
    { id: 'garden', label: t('inventory.garden'), icon: <Flower2 size={14} strokeWidth={1.5} /> },
  ]

  const handleCreate = () => {
    if (!form.name.trim()) { toast.error(t('inventory.fillName')); return }
    const qty = parseInt(form.quantity) || 0
    const min = parseInt(form.minimum) || 1
    const status = qty <= 0 ? 'critical' : qty < min ? 'low' : 'ok'
    addInventoryItem({
      id: `inv-new-${Date.now()}`, name: form.name.trim(),
      category: form.category === 'all' ? 'other' : form.category as any,
      currentQuantity: qty, minimumThreshold: min, unit: form.unit || 'unidade',
      preferredBrand: form.brand || undefined, status: status as any,
    })
    toast.success(`"${form.name}" ${t('inventory.addedToStock')}`)
    setForm({ name: '', category: 'other', quantity: '', minimum: '', unit: 'unidade', brand: '' }); setShowForm(false)
  }

  return (
    <div className="page-enter">
      <Header title={t('inventory.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('inventory.title')}</h1>
            <div className="flex items-center gap-3">
              {criticalCount > 0 && <span className="text-xs text-status-alert bg-status-alert-soft border border-status-alert-border px-2 py-0.5 rounded-full flex items-center gap-1"><AlertTriangle size={10} strokeWidth={1.5} />{criticalCount} {criticalCount > 1 ? t('inventory.criticalPlural') : t('inventory.critical')}</span>}
              {lowCount > 0 && <span className="text-xs text-status-attention bg-status-attention-soft border border-status-attention-border px-2 py-0.5 rounded-full">{lowCount} {lowCount > 1 ? t('inventory.lowPlural') : t('inventory.low')}</span>}
            </div>
          </div>
          <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
            <Plus size={16} strokeWidth={1.5} /><span className="hidden sm:inline">{t('inventory.newItem')}</span>
          </button>
        </div>

        {showForm && (
          <div className="card-luxury p-5 mb-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('inventory.newStockItem')}</h3>
              <button onClick={() => setShowForm(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
            </div>
            <div className="space-y-3">
              <input type="text" placeholder={t('inventory.itemName')} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" autoFocus />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select value={form.category} onChange={e => setForm(p => ({ ...p, category: e.target.value as CategoryFilter }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                  <option value="food">{t('inventory.food')}</option><option value="beverage">{t('inventory.beverage')}</option><option value="cleaning">{t('inventory.cleaning')}</option>
                  <option value="amenities">{t('inventory.amenities')}</option><option value="pool">{t('inventory.pool')}</option><option value="garden">{t('inventory.garden')}</option><option value="other">{t('inventory.others')}</option>
                </select>
                <input type="text" placeholder={t('inventory.brand')} value={form.brand} onChange={e => setForm(p => ({ ...p, brand: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input type="number" inputMode="numeric" placeholder={t('inventory.currentQty')} value={form.quantity} onChange={e => setForm(p => ({ ...p, quantity: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 min-w-0" />
                <input type="number" inputMode="numeric" placeholder={t('inventory.minQty')} value={form.minimum} onChange={e => setForm(p => ({ ...p, minimum: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 min-w-0" />
                <input type="text" placeholder={t('inventory.unit')} value={form.unit} onChange={e => setForm(p => ({ ...p, unit: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 min-w-0" />
              </div>
              <button onClick={handleCreate} disabled={!form.name.trim()} className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                <Plus size={14} strokeWidth={1.5} /> {t('inventory.addToStock')}
              </button>
            </div>
          </div>
        )}

        <div className="relative mb-4">
          <Search size={16} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
          <input type="text" placeholder={t('inventory.searchItem')} value={search} onChange={e => setSearch(e.target.value)} className="w-full pl-9 pr-4 py-2.5 bg-white border border-bone-200 rounded-xl text-sm text-ink-600 placeholder:text-ink-300 focus:outline-none focus:border-sage-400" />
        </div>

        <div className="flex gap-2 flex-wrap mb-4">
          {categories.map(cat => (
            <button key={cat.id} onClick={() => setCategoryFilter(cat.id)} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${categoryFilter === cat.id ? 'bg-ink-600 text-white' : 'bg-bone-100 text-ink-500 hover:bg-bone-200'}`}>
              {cat.icon} {cat.label}
            </button>
          ))}
        </div>

        <div className="flex gap-2 mb-6">
          {[{ id: 'all', label: t('all') }, { id: 'critical', label: t('inventory.critical') }, { id: 'low', label: t('inventory.low') }, { id: 'ok', label: 'OK' }].map(s => (
            <button key={s.id} onClick={() => setStatusFilter(s.id as typeof statusFilter)} className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${statusFilter === s.id ? 'bg-white border border-bone-300 shadow-luxury text-ink-600' : 'text-ink-400 hover:text-ink-500'}`}>{s.label}</button>
          ))}
        </div>

        {filtered.length === 0 && (
          <div className="card-luxury">
            <EmptyState
              icon={<Package size={24} strokeWidth={1.5} className="text-sage-500" />}
              title={t('empty.inventory.title')}
              description={t('empty.inventory.description')}
              action={
                <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
                  <Plus size={14} strokeWidth={1.5} /> {t('inventory.newItem')}
                </button>
              }
            />
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map(item => {
            const pct = (item.currentQuantity / item.minimumThreshold) * 100
            const barColor = item.status === 'critical' ? 'bg-status-red' : item.status === 'low' ? 'bg-status-yellow' : 'bg-sage-400'
            const borderColor = item.status === 'critical' ? 'border-status-alert-border' : item.status === 'low' ? 'border-status-attention-border' : 'border-bone-200'
            return (
              <div key={item.id} className={`card-luxury p-4 border ${borderColor}`}>
                <div className="flex items-start justify-between mb-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-ink-600 truncate">{item.name}</p>
                    <p className="text-xs text-ink-400 mt-0.5">{getCategoryLabel(item.category)}</p>
                    {item.preferredBrand && <p className="text-xs text-ink-300 mt-0.5">{item.preferredBrand}</p>}
                  </div>
                  <div className={`w-2.5 h-2.5 rounded-full mt-1 flex-shrink-0 ${item.status === 'critical' ? 'status-dot-red' : item.status === 'low' ? 'status-dot-yellow' : 'status-dot-green'}`} />
                </div>
                <div className="flex items-center gap-2 mb-2">
                  <span className={`font-display text-xl font-medium ${item.status === 'critical' ? 'text-status-alert' : item.status === 'low' ? 'text-status-attention' : 'text-ink-600'}`}>{item.currentQuantity}</span>
                  <span className="text-xs text-ink-400">{item.unit}</span>
                </div>
                <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden mb-1"><div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(pct, 100)}%` }} /></div>
                <p className="text-xs text-ink-300">{t('inventory.minimum')}: {item.minimumThreshold} {item.unit}</p>
                {item.status !== 'ok' && (
                  <button onClick={() => toast.success(`${item.name} ${t('inventory.addedToShopping')}`)} className="mt-3 w-full text-xs py-1.5 border border-sage-300 text-sage-700 rounded-lg hover:bg-sage-50 transition-colors font-medium">+ {t('inventory.addToShopping')}</button>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
