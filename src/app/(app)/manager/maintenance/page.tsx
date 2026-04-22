'use client'

import { useState, useRef } from 'react'
import Link from 'next/link'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { useData } from '@/contexts/DataContext'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { EmptyState } from '@/components/shared/EmptyState'
import { Plus, Wrench, Calendar, AlertTriangle, Snowflake, Waves, Bug, Zap, Flower2, Droplets, ShieldAlert, X, CheckCircle2 } from 'lucide-react'
import toast from 'react-hot-toast'

const maintenanceTypeIcons: Record<string, React.ReactNode> = {
  ac: <Snowflake size={20} strokeWidth={1.5} />, pool: <Waves size={20} strokeWidth={1.5} />,
  pest: <Bug size={20} strokeWidth={1.5} />, generator: <Zap size={20} strokeWidth={1.5} />,
  garden: <Flower2 size={20} strokeWidth={1.5} />, water: <Droplets size={20} strokeWidth={1.5} />,
  safety: <ShieldAlert size={20} strokeWidth={1.5} />,
}

export default function MaintenancePage() {
  const { tickets, addTicket, preventiveMaintenance } = useData()
  const { t } = useTheme()
  const { formatDate, formatRelative } = useLocalizedFormatters()
  const [view, setView] = useState<'tickets' | 'preventive'>('tickets')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ title: '', description: '', area: '', priority: 'medium' as 'low' | 'medium' | 'high' | 'urgent', photoPreview: '' })
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handlePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => setForm(p => ({ ...p, photoPreview: ev.target?.result as string }))
    reader.readAsDataURL(file)
  }

  const openTickets = tickets.filter(t => t.status !== 'resolved')
  const resolvedTickets = tickets.filter(t => t.status === 'resolved')
  const urgentPrev = preventiveMaintenance.filter(pm => {
    const daysUntil = Math.ceil((new Date(pm.nextDue).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
    return daysUntil <= 7
  })

  const handleCreate = () => {
    if (!form.title.trim()) { toast.error(t('maintenance.fillTitle')); return }
    addTicket({
      id: `tick-new-${Date.now()}`, title: form.title.trim(), description: form.description,
      area: form.area || 'Geral', priority: form.priority, status: 'open',
      photoUrl: form.photoPreview || '', reportedBy: 'fernanda', reportedByName: 'Fernanda Oliveira',
      createdAt: new Date(),
    })
    toast.success(`"${form.title}" ${t('maintenance.created')}`)
    setForm({ title: '', description: '', area: '', priority: 'medium', photoPreview: '' }); setShowForm(false)
  }

  return (
    <div className="page-enter">
      <Header title={t('maintenance.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('maintenance.title')}</h1>
            <p className="text-sm text-ink-400">{openTickets.length} {t('maintenance.openTickets')} · {urgentPrev.length} {t('maintenance.nearPreventive')}</p>
          </div>
          <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
            <Plus size={16} strokeWidth={1.5} /><span className="hidden sm:inline">{t('maintenance.newTicket')}</span>
          </button>
        </div>

        {showForm && (
          <div className="card-luxury p-5 mb-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('maintenance.newTicket')}</h3>
              <button onClick={() => setShowForm(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
            </div>
            <div className="space-y-3">
              <input type="text" placeholder={t('maintenance.ticketTitle')} value={form.title} onChange={e => setForm(p => ({ ...p, title: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" autoFocus />
              <textarea placeholder={t('maintenance.problemDesc')} value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} rows={2} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 resize-none" />
              <div className="grid grid-cols-2 gap-2">
                <input type="text" placeholder={t('maintenance.areaPlaceholder')} value={form.area} onChange={e => setForm(p => ({ ...p, area: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                <select value={form.priority} onChange={e => setForm(p => ({ ...p, priority: e.target.value as typeof form.priority }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                  <option value="low">{t('maintenance.low')}</option><option value="medium">{t('maintenance.medium')}</option><option value="high">{t('maintenance.high')}</option><option value="urgent">{t('maintenance.urgent')}</option>
                </select>
              </div>
              {/* Photo upload */}
              <div>
                <input ref={fileInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePhoto} />
                {form.photoPreview ? (
                  <div className="relative">
                    <img src={form.photoPreview} alt={t('maintenance.photo')} className="w-full h-32 object-cover rounded-xl border border-bone-200" />
                    <button onClick={() => setForm(p => ({ ...p, photoPreview: '' }))} className="absolute top-2 right-2 w-6 h-6 bg-white/80 rounded-full flex items-center justify-center"><X size={12} strokeWidth={1.5} /></button>
                  </div>
                ) : (
                  <button onClick={() => fileInputRef.current?.click()} type="button" className="w-full py-3 border border-dashed border-bone-300 rounded-xl text-xs text-ink-400 hover:border-sage-400 hover:text-sage-600 transition-colors flex items-center justify-center gap-2">
                    <Plus size={14} strokeWidth={1.5} /> {t('maintenance.addPhoto')}
                  </button>
                )}
              </div>
              <button onClick={handleCreate} disabled={!form.title.trim()} className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                <Plus size={14} strokeWidth={1.5} /> {t('maintenance.openTicket')}
              </button>
            </div>
          </div>
        )}

        <div className="flex gap-1 bg-bone-100 rounded-xl p-1 mb-6 w-fit">
          <button onClick={() => setView('tickets')} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${view === 'tickets' ? 'bg-white text-ink-600 shadow-luxury' : 'text-ink-400'}`}><Wrench size={14} strokeWidth={1.5} /> {t('maintenance.tickets')}</button>
          <button onClick={() => setView('preventive')} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${view === 'preventive' ? 'bg-white text-ink-600 shadow-luxury' : 'text-ink-400'}`}><Calendar size={14} strokeWidth={1.5} /> {t('maintenance.preventive')}</button>
        </div>

        {view === 'tickets' ? (
          <div className="space-y-6">
            {tickets.length === 0 && (
              <div className="card-luxury">
                <EmptyState
                  icon={<CheckCircle2 size={24} strokeWidth={1.5} className="text-sage-500" />}
                  title={t('empty.maintenance.tickets')}
                  description={t('empty.maintenance.ticketsDesc')}
                  action={
                    <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
                      <Plus size={14} strokeWidth={1.5} /> {t('maintenance.newTicket')}
                    </button>
                  }
                />
              </div>
            )}
            {openTickets.length > 0 && (
              <div>
                <div className="flex items-center gap-2 mb-3"><AlertTriangle size={15} strokeWidth={1.5} className="text-clay-300" /><h2 className="font-medium text-ink-600">{t('maintenance.open')} ({openTickets.length})</h2></div>
                <div className="space-y-3">
                  {openTickets.map(ticket => (
                    <Link key={ticket.id} href={`/manager/maintenance/${ticket.id}`} className="card-luxury p-4 flex items-start gap-4 hover:shadow-luxury-md transition-shadow">
                      {ticket.photoUrl ? <img src={ticket.photoUrl} alt="" className="w-16 h-16 object-cover rounded-xl flex-shrink-0" /> : <div className="w-16 h-16 bg-bone-100 rounded-xl flex items-center justify-center flex-shrink-0"><Wrench size={20} strokeWidth={1.5} className="text-ink-300" /></div>}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2 mb-1"><h3 className="font-medium text-sm text-ink-600">{ticket.title}</h3><StatusBadge status={ticket.priority} type="priority" size="sm" /></div>
                        <p className="text-xs text-ink-400 line-clamp-2 mb-2">{ticket.description}</p>
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="text-xs bg-bone-100 text-ink-500 px-2 py-0.5 rounded-full">{ticket.area}</span>
                          <span className="text-xs text-ink-400">{t('maintenance.by')} {ticket.reportedByName}</span>
                          <span className="text-xs text-ink-300">{formatRelative(ticket.createdAt)}</span>
                        </div>
                        {ticket.supplierName && <p className="text-xs text-sage-600 mt-1.5">{t('maintenance.assigned')}: {ticket.supplierName}</p>}
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            )}
            {resolvedTickets.length > 0 && (
              <div>
                <div className="flex items-center gap-3 mb-3"><h2 className="font-medium text-ink-500 text-sm">{t('maintenance.resolved')}</h2><div className="flex-1 h-px bg-bone-200" /></div>
                <div className="space-y-2">
                  {resolvedTickets.map(ticket => (
                    <div key={ticket.id} className="card-luxury p-3 flex items-center gap-3 opacity-60">
                      <div className="w-2 h-2 rounded-full bg-sage-400 flex-shrink-0" />
                      <div className="flex-1 min-w-0"><p className="text-sm text-ink-500 truncate">{ticket.title}</p><p className="text-xs text-ink-400">{ticket.area}</p></div>
                      <StatusBadge status="resolved" size="sm" />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {preventiveMaintenance.length === 0 && (
              <div className="card-luxury">
                <EmptyState
                  icon={<Calendar size={24} strokeWidth={1.5} className="text-sage-500" />}
                  title={t('empty.maintenance.preventive')}
                  description={t('empty.maintenance.preventiveDesc')}
                />
              </div>
            )}
            {preventiveMaintenance.sort((a, b) => new Date(a.nextDue).getTime() - new Date(b.nextDue).getTime()).map(pm => {
              const daysUntil = Math.ceil((new Date(pm.nextDue).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
              const isUrgent = daysUntil <= 7; const isOverdue = daysUntil < 0
              return (
                <div key={pm.id} className={`card-luxury p-4 ${isUrgent ? 'border-status-attention-border' : ''}`}>
                  <div className="flex items-start gap-4">
                    <div className="text-ink-400 flex-shrink-0">{maintenanceTypeIcons[pm.type] || <Wrench size={20} strokeWidth={1.5} />}</div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div><h3 className="font-medium text-sm text-ink-600">{pm.name}</h3><p className="text-xs text-ink-400 mt-0.5">{pm.area}</p></div>
                        <div className={`text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0 ${isOverdue ? 'bg-status-alert-soft text-status-alert border border-status-alert-border' : isUrgent ? 'bg-status-attention-soft text-status-attention border border-status-attention-border' : 'bg-sage-50 text-sage-600 border border-sage-200'}`}>
                          {isOverdue ? t('maintenance.overdue') : isUrgent ? `${daysUntil} ${t('maintenance.days')}` : formatDate(pm.nextDue)}
                        </div>
                      </div>
                      <div className="flex items-center gap-4 mt-2 text-xs text-ink-400">
                        <span>{t('maintenance.every')} {pm.frequencyDays} {t('maintenance.days')}</span>
                        {pm.lastDone && <span>{t('maintenance.last')}: {formatDate(pm.lastDone)}</span>}
                        {pm.supplierName && <span className="text-sage-600">{pm.supplierName}</span>}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
