'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { useTheme } from '@/contexts/ThemeContext'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Plus, Camera, MapPin, AlertCircle, Wrench } from 'lucide-react'
import toast from 'react-hot-toast'

export default function StaffTicketsPage() {
  const { formatRelative } = useLocalizedFormatters()
  const { t } = useTheme()
  const { tickets: maintenanceTickets } = useData()
  const [showForm, setShowForm] = useState(false)
  const [formData, setFormData] = useState({
    area: '',
    priority: 'medium',
    description: '',
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    toast.success(t('tickets.submittedToast') + ' 🔧')
    setShowForm(false)
    setFormData({ area: '', priority: 'medium', description: '' })
  }

  const areas = ['Cozinha', 'Jardim', 'Piscina', 'Suíte 1', 'Suíte 2', 'Suíte 3', 'Banheiro', 'Sala de Estar', 'Garagem', 'Outros']

  return (
    <div className="page-enter">
      <Header title={t('tickets.header')} />
      <div className="px-4 py-6 max-w-2xl mx-auto">

        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm mb-1">{t('tickets.title')}</h1>
            <p className="text-sm text-ink-400">{maintenanceTickets.filter(tk => tk.status !== 'resolved').length} {t('tickets.open')}</p>
          </div>
          <button
            onClick={() => setShowForm(!showForm)}
            className="flex items-center gap-2 bg-ink-600 hover:bg-ink-700 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors"
          >
            <Plus size={16} strokeWidth={1.5} />
            {t('tickets.newTicket')}
          </button>
        </div>

        {/* New Ticket Form */}
        {showForm && (
          <div className="card-luxury p-5 mb-6 border-sage-200 bg-sage-50/30">
            <h2 className="font-display text-lg text-ink-600 mb-4">{t('tickets.title')}</h2>
            <form onSubmit={handleSubmit} className="space-y-4">

              {/* Photo */}
              <div>
                <button
                  type="button"
                  onClick={() => toast.success(t('tickets.cameraOpened'))}
                  className="w-full h-32 border-2 border-dashed border-ink-200 rounded-xl flex flex-col items-center justify-center gap-2 text-ink-400 hover:border-sage-400 hover:text-sage-600 transition-colors"
                >
                  <Camera size={24} strokeWidth={1.5} />
                  <span className="text-sm">{t('tickets.photoRequired')}</span>
                </button>
              </div>

              {/* Area */}
              <div>
                <label className="block text-xs font-medium text-ink-500 uppercase tracking-wide mb-2">
                  <MapPin size={11} strokeWidth={1.5} className="inline mr-1" />
                  {t('tickets.location')}
                </label>
                <select
                  value={formData.area}
                  onChange={e => setFormData(f => ({ ...f, area: e.target.value }))}
                  required
                  className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm text-ink-600 bg-white focus:outline-none focus:border-sage-400 transition-colors"
                >
                  <option value="">{t('tickets.selectLocation')}</option>
                  {areas.map(a => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>

              {/* Priority */}
              <div>
                <label className="block text-xs font-medium text-ink-500 uppercase tracking-wide mb-2">
                  <AlertCircle size={11} strokeWidth={1.5} className="inline mr-1" />
                  {t('tickets.urgency')}
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {[
                    { id: 'low', label: t('priority.low'), color: 'border-status-ready-border bg-status-ready-soft text-status-ready-text' },
                    { id: 'medium', label: t('priority.medium'), color: 'border-status-attention-border bg-status-attention-soft text-status-attention-text' },
                    { id: 'high', label: t('priority.high'), color: 'border-status-alert-border bg-status-alert-soft text-orange-700' },
                    { id: 'urgent', label: t('priority.urgent'), color: 'border-status-alert-border bg-status-alert-soft text-status-alert-text' },
                  ].map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setFormData(f => ({ ...f, priority: p.id }))}
                      className={`py-2 rounded-lg text-xs font-medium border transition-all ${
                        formData.priority === p.id ? p.color + ' ring-2 ring-offset-1 ring-current' : 'border-bone-200 text-ink-400'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Description */}
              <div>
                <label className="block text-xs font-medium text-ink-500 uppercase tracking-wide mb-2">{t('description')}</label>
                <textarea
                  value={formData.description}
                  onChange={e => setFormData(f => ({ ...f, description: e.target.value }))}
                  required
                  placeholder={t('tickets.descriptionPlaceholder')}
                  rows={3}
                  className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm text-ink-600 bg-white focus:outline-none focus:border-sage-400 transition-colors resize-none"
                />
              </div>

              <div className="flex gap-3">
                <button type="button" onClick={() => setShowForm(false)} className="flex-1 py-3 border border-bone-200 text-ink-500 rounded-xl text-sm font-medium hover:bg-bone-50 transition-colors">
                  {t('cancel')}
                </button>
                <button type="submit" className="flex-1 py-3 bg-ink-600 text-white rounded-xl text-sm font-medium hover:bg-ink-700 transition-colors">
                  {t('tickets.submit')}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Tickets List */}
        <div className="space-y-3">
          {maintenanceTickets.map(ticket => (
            <div key={ticket.id} className="card-luxury p-4">
              <div className="flex items-start gap-3">
                {ticket.photoUrl ? (
                  <img src={ticket.photoUrl} alt="" className="w-14 h-14 rounded-xl object-cover flex-shrink-0" />
                ) : (
                  <div className="w-14 h-14 rounded-xl bg-bone-100 flex items-center justify-center flex-shrink-0">
                    <Wrench size={18} strokeWidth={1.5} className="text-ink-300" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium text-ink-600">{ticket.title}</p>
                    <StatusBadge status={ticket.status} size="sm" />
                  </div>
                  <p className="text-xs text-ink-400 mt-0.5">{ticket.area} · {formatRelative(ticket.createdAt)}</p>
                  <StatusBadge status={ticket.priority} type="priority" size="sm" className="mt-1.5" />
                  {ticket.supplierName && (
                    <p className="text-xs text-sage-600 mt-1.5">Atribuído: {ticket.supplierName}</p>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
