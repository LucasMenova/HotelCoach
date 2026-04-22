'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { formatCurrency } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { Phone, Mail, Star, Plus, X, MessageCircle, Users } from 'lucide-react'
import toast from 'react-hot-toast'

export default function SuppliersPage() {
  const { supplierList, addSupplier } = useData()
  const { t } = useTheme()
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ name: '', serviceType: '', phone: '', email: '', notes: '' })

  const handleCreate = () => {
    if (!form.name.trim() || !form.phone.trim()) { toast.error(t('suppliers.fillNamePhone')); return }
    addSupplier({
      id: `sup-new-${Date.now()}`, name: form.name.trim(), serviceType: form.serviceType || 'Geral',
      phone: form.phone.trim(), email: form.email || undefined, rating: 0,
      notes: form.notes || undefined, totalSpent: 0,
    })
    toast.success(`${form.name} ${t('suppliers.registered2')}`)
    setForm({ name: '', serviceType: '', phone: '', email: '', notes: '' }); setShowForm(false)
  }

  return (
    <div className="page-enter">
      <Header title={t('suppliers.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('suppliers.title')}</h1>
            <p className="text-sm text-ink-400">{supplierList.length} {t('suppliers.registered')}</p>
          </div>
          <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
            <Plus size={16} strokeWidth={1.5} /><span className="hidden sm:inline">{t('suppliers.new')}</span>
          </button>
        </div>

        {showForm && (
          <div className="card-luxury p-5 mb-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('suppliers.newSupplier')}</h3>
              <button onClick={() => setShowForm(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input type="text" placeholder={t('suppliers.supplierName')} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" autoFocus />
                <input type="text" placeholder={t('suppliers.serviceType')} value={form.serviceType} onChange={e => setForm(p => ({ ...p, serviceType: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input type="tel" placeholder={t('phone')} value={form.phone} onChange={e => setForm(p => ({ ...p, phone: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                <input type="email" placeholder={`${t('email')} (${t('optional')})`} value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              </div>
              <input type="text" placeholder={`${t('notes')} (${t('optional')})`} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              <button onClick={handleCreate} disabled={!form.name.trim() || !form.phone.trim()} className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                <Plus size={14} strokeWidth={1.5} /> {t('suppliers.registerSupplier')}
              </button>
            </div>
          </div>
        )}

        {supplierList.length === 0 && (
          <div className="card-luxury">
            <EmptyState
              icon={<Users size={24} strokeWidth={1.5} className="text-sage-500" />}
              title={t('empty.suppliers.title')}
              description={t('empty.suppliers.description')}
              action={
                <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
                  <Plus size={14} strokeWidth={1.5} /> {t('suppliers.new')}
                </button>
              }
            />
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {supplierList.map(supplier => (
            <div key={supplier.id} className="card-luxury p-5">
              <div className="flex items-start gap-4 mb-4">
                <div className="w-11 h-11 bg-sage-100 rounded-xl flex items-center justify-center text-sage-700 font-display text-lg font-medium flex-shrink-0">{supplier.name.charAt(0)}</div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-medium text-ink-600">{supplier.name}</h3>
                  <p className="text-xs text-ink-400 mt-0.5">{supplier.serviceType}</p>
                  <div className="flex items-center gap-0.5 mt-1.5">
                    {[...Array(5)].map((_, i) => <Star key={i} size={12} strokeWidth={1.5} className={i < supplier.rating ? 'text-amber-400 fill-amber-400' : 'text-ink-200'} />)}
                  </div>
                </div>
                {supplier.totalSpent ? (
                  <div className="text-right flex-shrink-0"><p className="text-xs text-ink-400">{t('suppliers.totalPaid')}</p><p className="text-sm font-medium text-ink-600">{formatCurrency(supplier.totalSpent)}</p></div>
                ) : null}
              </div>
              {supplier.notes && <p className="text-xs text-ink-500 bg-bone-50 rounded-lg px-3 py-2 mb-4">{supplier.notes}</p>}
              <div className="flex items-center gap-2">
                <button onClick={() => toast.success(`${t('suppliers.calling')} ${supplier.name}`)} className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-bone-200 text-ink-500 rounded-lg text-xs font-medium hover:bg-bone-50 transition-colors"><Phone size={12} strokeWidth={1.5} />{supplier.phone}</button>
                <a href={`https://wa.me/${supplier.phone.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-1.5 p-2 border border-status-ready-border text-status-ready rounded-lg hover:bg-status-ready-soft transition-colors"><MessageCircle size={14} strokeWidth={1.5} /></a>
                {supplier.email && <a href={`mailto:${supplier.email}`} className="flex items-center justify-center gap-1.5 p-2 border border-bone-200 text-ink-500 rounded-lg hover:bg-bone-50 transition-colors"><Mail size={14} strokeWidth={1.5} /></a>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
