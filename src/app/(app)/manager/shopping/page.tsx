'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useData } from '@/contexts/DataContext'
import { formatCurrency } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { ShoppingCart, Check, Plus, X } from 'lucide-react'
import toast from 'react-hot-toast'

export default function ShoppingPage() {
  const { t } = useTheme()
  const { shoppingItems, addShoppingItem, updateShoppingItem } = useData()
  const [items, setItems] = useState(shoppingItems)
  const [showAddForm, setShowAddForm] = useState(false)
  const [newItem, setNewItem] = useState({ name: '', quantity: '1', unit: 'unidade', store: '', price: '', payment: 'corporate_card' })

  const toggleItem = (id: string) => {
    const item = items.find(i => i.id === id)
    setItems(prev => prev.map(i => i.id === id ? { ...i, purchased: !i.purchased } : i))
    if (item) updateShoppingItem(id, { purchased: !item.purchased })
  }

  const addItem = () => {
    if (!newItem.name.trim()) return
    const item = {
      id: `s-new-${Date.now()}`,
      name: newItem.name.trim(),
      quantity: parseInt(newItem.quantity) || 1,
      unit: newItem.unit || 'unidade',
      store: newItem.store || undefined,
      purchased: false,
      price: parseFloat(newItem.price) || undefined,
    }
    setItems(prev => [item, ...prev])
    addShoppingItem(item)
    setNewItem({ name: '', quantity: '1', unit: 'unidade', store: '', price: '', payment: 'corporate_card' })
    setShowAddForm(false)
    toast.success(`"${item.name}" ${t('shopping.addedToList')}`)
  }

  const pending = items.filter(i => !i.purchased)
  const purchased = items.filter(i => i.purchased)
  const totalEstimate = items.reduce((sum, i) => sum + (i.price || 0) * i.quantity, 0)
  const purchasedTotal = purchased.reduce((sum, i) => sum + (i.price || 0) * i.quantity, 0)

  const groupedByStore = pending.reduce<Record<string, typeof items>>((acc, item) => {
    const store = item.store || t('shopping.noStore')
    if (!acc[store]) acc[store] = []
    acc[store].push(item)
    return acc
  }, {})

  return (
    <div className="page-enter">
      <Header title={t('nav.shopping')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">

        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('shopping.title')}</h1>
            <p className="text-sm text-ink-400">
              {pending.length} {t('shopping.pending')} · {purchased.length} {t('shopping.purchased')}
            </p>
          </div>
          <button
            onClick={() => setShowAddForm(true)}
            className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors"
          >
            <Plus size={16} strokeWidth={1.5} />
            <span className="hidden sm:inline">{t('shopping.add')}</span>
          </button>
        </div>

        {/* Add Item Form */}
        {showAddForm && (
          <div className="card-luxury p-5 mb-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('shopping.newItem')}</h3>
              <button onClick={() => setShowAddForm(false)} className="p-1 hover:bg-bone-50 rounded-lg">
                <X size={16} strokeWidth={1.5} className="text-ink-400" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="text"
                placeholder={t('shopping.itemName')}
                value={newItem.name}
                onChange={e => setNewItem(prev => ({ ...prev, name: e.target.value }))}
                className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm text-ink-600 bg-white focus:outline-none focus:border-sage-400 transition-colors"
                autoFocus
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder={t('shopping.qty')}
                  value={newItem.quantity}
                  onChange={e => setNewItem(prev => ({ ...prev, quantity: e.target.value }))}
                  className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm text-ink-600 bg-white focus:outline-none focus:border-sage-400"
                />
                <input
                  type="text"
                  placeholder={t('inventory.unit')}
                  value={newItem.unit}
                  onChange={e => setNewItem(prev => ({ ...prev, unit: e.target.value }))}
                  className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm text-ink-600 bg-white focus:outline-none focus:border-sage-400"
                />
                <input
                  type="text"
                  placeholder={t('shopping.price')}
                  value={newItem.price}
                  onChange={e => setNewItem(prev => ({ ...prev, price: e.target.value }))}
                  className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm text-ink-600 bg-white focus:outline-none focus:border-sage-400"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder={`${t('shopping.store')} (${t('optional')})`}
                  value={newItem.store}
                  onChange={e => setNewItem(prev => ({ ...prev, store: e.target.value }))}
                  className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm text-ink-600 bg-white focus:outline-none focus:border-sage-400"
                />
                <select
                  value={newItem.payment}
                  onChange={e => setNewItem(prev => ({ ...prev, payment: e.target.value }))}
                  className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm text-ink-600 bg-white focus:outline-none focus:border-sage-400"
                >
                  <option value="corporate_card">{t('shopping.corporateCard')}</option>
                  <option value="pix">{t('shopping.pix')}</option>
                  <option value="boleto">{t('shopping.boleto')}</option>
                  <option value="cash">{t('shopping.cash')}</option>
                  <option value="debit">{t('shopping.debit')}</option>
                </select>
              </div>
              <button
                onClick={addItem}
                disabled={!newItem.name.trim()}
                className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
              >
                <Plus size={14} strokeWidth={1.5} />
                {t('shopping.addToList')}
              </button>
            </div>
          </div>
        )}

        {/* Summary */}
        <div className="card-luxury p-4 mb-6 flex items-center justify-between">
          <div>
            <p className="text-xs text-ink-400 mb-0.5">{t('shopping.totalEstimate')}</p>
            <p className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md">{formatCurrency(totalEstimate)}</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-ink-400 mb-0.5">{t('shopping.alreadyPurchased')}</p>
            <p className="font-display text-xl text-sage-600">{formatCurrency(purchasedTotal)}</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-ink-400 mb-0.5">{t('shopping.remaining')}</p>
            <p className="font-display text-xl text-status-attention">{formatCurrency(totalEstimate - purchasedTotal)}</p>
          </div>
        </div>

        {/* Empty state */}
        {items.length === 0 && (
          <div className="card-luxury">
            <EmptyState
              icon={<ShoppingCart size={24} strokeWidth={1.5} className="text-sage-500" />}
              title={t('empty.shopping.title')}
              description={t('empty.shopping.description')}
              action={
                <button onClick={() => setShowAddForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
                  <Plus size={14} strokeWidth={1.5} /> {t('shopping.add')}
                </button>
              }
            />
          </div>
        )}

        {/* Items by Store */}
        {Object.entries(groupedByStore).map(([store, storeItems]) => (
          <div key={store} className="mb-5">
            <div className="flex items-center gap-2 mb-2">
              <ShoppingCart size={14} strokeWidth={1.5} className="text-sage-500" />
              <h3 className="text-sm font-medium text-ink-500">{store}</h3>
              <div className="flex-1 h-px bg-bone-200" />
              <span className="text-xs text-ink-400">{storeItems.length} {t('common.items')}</span>
            </div>
            <div className="space-y-2">
              {storeItems.map(item => (
                <div
                  key={item.id}
                  className="card-luxury flex items-center gap-3 p-3 cursor-pointer hover:shadow-luxury-md transition-shadow"
                  onClick={() => toggleItem(item.id)}
                >
                  <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                    item.purchased ? 'bg-sage-500 border-sage-500' : 'border-ink-200'
                  }`}>
                    {item.purchased && <Check size={12} strokeWidth={1.5} className="text-white" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm font-medium ${item.purchased ? 'line-through text-ink-400' : 'text-ink-600'}`}>
                      {item.name}
                    </p>
                    <p className="text-xs text-ink-400">{item.quantity} {item.unit}</p>
                  </div>
                  {item.price && (
                    <p className="text-sm text-ink-500 flex-shrink-0">{formatCurrency(item.price * item.quantity)}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}

        {/* Purchased section */}
        {purchased.length > 0 && (
          <div className="mt-6">
            <div className="flex items-center gap-3 mb-2">
              <Check size={14} strokeWidth={1.5} className="text-sage-500" />
              <h3 className="text-sm font-medium text-ink-400">{t('shopping.purchased')} ({purchased.length})</h3>
              <div className="flex-1 h-px bg-bone-200" />
            </div>
            <div className="space-y-1.5 opacity-60">
              {purchased.map(item => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 px-3 py-2 cursor-pointer"
                  onClick={() => toggleItem(item.id)}
                >
                  <div className="w-5 h-5 rounded-full bg-sage-400 flex items-center justify-center flex-shrink-0">
                    <Check size={11} strokeWidth={1.5} className="text-white" />
                  </div>
                  <p className="text-sm line-through text-ink-400 flex-1">{item.name}</p>
                  {item.price && (
                    <p className="text-xs text-ink-400">{formatCurrency(item.price * item.quantity)}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
