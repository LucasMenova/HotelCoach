'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { Plus, User, Calendar, AlertCircle, X } from 'lucide-react'
import toast from 'react-hot-toast'

export default function GuestsPage() {
  const { guests, addGuest } = useData()
  const { t } = useTheme()
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ name: '', type: 'Visitante', arrival: '', departure: '', restrictions: '', notes: '' })

  const handleCreate = () => {
    if (!form.name.trim()) { toast.error(t('guests.fillName')); return }
    addGuest({
      id: `g-new-${Date.now()}`, name: form.name.trim(), type: form.type,
      arrival: form.arrival || 'A definir', departure: form.departure || 'A definir',
      restrictions: form.restrictions ? form.restrictions.split(',').map(r => r.trim()).filter(Boolean) : [],
      notes: form.notes,
    })
    toast.success(`${t('guests.visitOf')} "${form.name}" ${t('guests.registered')}`)
    setForm({ name: '', type: 'Visitante', arrival: '', departure: '', restrictions: '', notes: '' }); setShowForm(false)
  }

  return (
    <div className="page-enter">
      <Header title={t('nav.guests')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('guests.title')}</h1>
            <p className="text-sm text-ink-400">{guests.length} {t('guests.upcoming')}</p>
          </div>
          <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
            <Plus size={16} strokeWidth={1.5} /><span className="hidden sm:inline">{t('guests.new')}</span>
          </button>
        </div>

        {showForm && (
          <div className="card-luxury p-5 mb-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('guests.newVisit')}</h3>
              <button onClick={() => setShowForm(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <input type="text" placeholder={t('guests.visitorName')} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" autoFocus />
                <select value={form.type} onChange={e => setForm(p => ({ ...p, type: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                  <option value="Visitante">{t('guests.visitor')}</option><option value="Família">{t('guests.family')}</option><option value="Profissional">{t('guests.professional')}</option><option value="Evento">{t('guests.event')}</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="text" placeholder={t('guests.arrivalPlaceholder')} value={form.arrival} onChange={e => setForm(p => ({ ...p, arrival: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                <input type="text" placeholder={t('guests.departurePlaceholder')} value={form.departure} onChange={e => setForm(p => ({ ...p, departure: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              </div>
              <input type="text" placeholder={t('guests.restrictionsPlaceholder')} value={form.restrictions} onChange={e => setForm(p => ({ ...p, restrictions: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              <input type="text" placeholder={t('notes')} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              <button onClick={handleCreate} disabled={!form.name.trim()} className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                <Plus size={14} strokeWidth={1.5} /> {t('guests.registerVisit')}
              </button>
            </div>
          </div>
        )}

        <div className="space-y-4">
          {guests.map(guest => (
            <div key={guest.id} className="card-luxury p-5">
              <div className="flex items-start gap-4 mb-4">
                <div className="w-12 h-12 rounded-full bg-bone-200 flex items-center justify-center flex-shrink-0">
                  {guest.photoUrl ? <img src={guest.photoUrl} alt={guest.name} className="w-12 h-12 rounded-full object-cover" /> : <User size={20} strokeWidth={1.5} className="text-ink-400" />}
                </div>
                <div className="flex-1">
                  <h3 className="font-medium text-ink-600">{guest.name}</h3>
                  <span className="text-xs bg-sage-50 border border-sage-200 text-sage-700 px-2 py-0.5 rounded-full">{guest.type}</span>
                  <div className="flex items-center gap-4 mt-2 text-xs text-ink-500">
                    <span><Calendar size={11} strokeWidth={1.5} className="inline mr-1" />{t('guests.arrival')}: {guest.arrival}</span>
                    <span>{t('guests.departure')}: {guest.departure}</span>
                  </div>
                </div>
              </div>
              {guest.restrictions.length > 0 && (
                <div className="bg-status-attention-soft border border-status-attention-border rounded-lg p-3 mb-3">
                  <div className="flex items-center gap-1.5 mb-2"><AlertCircle size={13} strokeWidth={1.5} className="text-status-attention" /><p className="text-xs font-medium text-status-attention-text">{t('guests.dietaryRestrictions')}</p></div>
                  <div className="flex flex-wrap gap-1.5">{guest.restrictions.map((r, i) => <span key={i} className="text-xs bg-white border border-status-attention-border text-status-attention-text px-2 py-0.5 rounded-full">{r}</span>)}</div>
                </div>
              )}
              {guest.notes && <p className="text-sm text-ink-500">{guest.notes}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
