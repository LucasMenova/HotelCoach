'use client'

import { useState } from 'react'
import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { formatTime } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { EmptyState } from '@/components/shared/EmptyState'
import { Plus, Calendar, UtensilsCrossed, Plane, Car, Wrench, Sparkles, User, PartyPopper, X, Users } from 'lucide-react'
import toast from 'react-hot-toast'

const eventTypeIcons: Record<string, React.ReactNode> = {
  meal: <UtensilsCrossed size={14} strokeWidth={1.5} />, arrival: <Plane size={14} strokeWidth={1.5} />,
  departure: <Car size={14} strokeWidth={1.5} />, maintenance: <Wrench size={14} strokeWidth={1.5} />,
  wellness: <Sparkles size={14} strokeWidth={1.5} />, visit: <User size={14} strokeWidth={1.5} />,
  event: <PartyPopper size={14} strokeWidth={1.5} />,
}

export default function ManagerSchedulePage() {
  const { events, addEvent } = useData()
  const { t } = useTheme()
  const { formatDate } = useLocalizedFormatters()

  const eventTypeLabels: Record<string, string> = {
    meal: t('schedule.meal'), arrival: t('schedule.arrival'), departure: t('schedule.departure'),
    maintenance: t('schedule.maintenance'), wellness: t('schedule.wellness'), visit: t('schedule.visit'), event: t('schedule.event'),
  }
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ title: '', type: 'event', date: '', time: '', description: '', guests: '' })

  const sorted = [...events].sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
  const groupedByDate = sorted.reduce<Record<string, typeof events>>((acc, event) => {
    const key = formatDate(event.startTime)
    if (!acc[key]) acc[key] = []
    acc[key].push(event)
    return acc
  }, {})

  const handleCreate = () => {
    if (!form.title.trim()) { toast.error(t('schedule.fillTitle')); return }
    const dateStr = form.date || new Date().toISOString().split('T')[0]
    const timeStr = form.time || '12:00'
    const startTime = new Date(`${dateStr}T${timeStr}:00`)
    addEvent({
      id: `evt-new-${Date.now()}`, title: form.title.trim(),
      type: form.type as any, startTime,
      description: form.description || undefined,
      guestCount: parseInt(form.guests) || undefined,
      color: '#3D7C6F',
    })
    toast.success(`${t('schedule.event')} "${form.title}" ${t('schedule.added')}`)
    setForm({ title: '', type: 'event', date: '', time: '', description: '', guests: '' }); setShowForm(false)
  }

  return (
    <div className="page-enter">
      <Header title={t('schedule.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('schedule.title')}</h1>
            <p className="text-sm text-ink-400">{t('schedule.subtitle')}</p>
          </div>
          <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
            <Plus size={16} strokeWidth={1.5} /><span className="hidden sm:inline">{t('schedule.newEvent')}</span>
          </button>
        </div>

        {showForm && (
          <div className="card-luxury p-5 mb-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base text-ink-600">{t('schedule.newEvent')}</h3>
              <button onClick={() => setShowForm(false)} className="p-1 hover:bg-bone-50 rounded-lg"><X size={16} strokeWidth={1.5} className="text-ink-400" /></button>
            </div>
            <div className="space-y-3">
              <input type="text" placeholder={t('schedule.eventTitle')} value={form.title} onChange={e => setForm(p => ({ ...p, title: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" autoFocus />
              <select value={form.type} onChange={e => setForm(p => ({ ...p, type: e.target.value }))} className="w-full px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400 text-ink-600">
                {Object.entries(eventTypeLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                <input type="time" value={form.time} onChange={e => setForm(p => ({ ...p, time: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input type="text" placeholder={`${t('description')} (${t('optional')})`} value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
                <input type="number" placeholder={t('schedule.guestCount')} value={form.guests} onChange={e => setForm(p => ({ ...p, guests: e.target.value }))} className="px-3 py-2.5 border border-bone-200 rounded-xl text-sm bg-white focus:outline-none focus:border-sage-400" />
              </div>
              <button onClick={handleCreate} disabled={!form.title.trim()} className="w-full py-2.5 bg-sage-500 hover:bg-sage-600 text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2">
                <Plus size={14} strokeWidth={1.5} /> {t('schedule.addEvent')}
              </button>
            </div>
          </div>
        )}

        <div className="space-y-6">
          {sorted.length === 0 && (
            <div className="card-luxury">
              <EmptyState
                icon={<Calendar size={24} strokeWidth={1.5} className="text-sage-500" />}
                title={t('empty.schedule.title')}
                description={t('empty.schedule.description')}
                action={
                  <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-sage-500 hover:bg-sage-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition-colors">
                    <Plus size={14} strokeWidth={1.5} /> {t('schedule.newEvent')}
                  </button>
                }
              />
            </div>
          )}
          {Object.entries(groupedByDate).map(([date, evts]) => (
            <div key={date}>
              <div className="flex items-center gap-3 mb-3">
                <h2 className="font-medium text-ink-500 text-sm">{date}</h2>
                <div className="flex-1 h-px bg-bone-200" />
                <span className="text-xs text-ink-400">{evts.length} {evts.length > 1 ? t('schedule.eventsPlural') : t('schedule.events')}</span>
              </div>
              <div className="space-y-2">
                {evts.map(event => (
                  <div key={event.id} className="card-luxury p-4">
                    <div className="flex items-start gap-3">
                      <div className="flex-shrink-0 w-14 text-center">
                        <p className="font-medium text-ink-600 text-sm">{formatTime(event.startTime)}</p>
                        {event.endTime && <p className="text-xs text-ink-400">{formatTime(event.endTime)}</p>}
                      </div>
                      <div className="w-1 self-stretch rounded-full flex-shrink-0 min-h-[40px]" style={{ backgroundColor: event.color || '#93B09A' }} />
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <span>{eventTypeIcons[event.type]}</span>
                          <h3 className="font-medium text-sm text-ink-600">{event.title}</h3>
                          <span className="text-xs bg-bone-100 text-ink-400 px-2 py-0.5 rounded-full">{eventTypeLabels[event.type]}</span>
                        </div>
                        {event.description && <p className="text-xs text-ink-500 mb-2">{event.description}</p>}
                        {event.operationalImpact && event.operationalImpact.length > 0 && (
                          <div>
                            <p className="text-xs font-medium text-ink-400 mb-1">{t('schedule.operationalImpact')}:</p>
                            <div className="flex flex-wrap gap-1.5">
                              {event.operationalImpact.map((area, i) => <span key={i} className="text-xs bg-sage-50 border border-sage-200 text-sage-700 px-2 py-0.5 rounded-full">{area}</span>)}
                            </div>
                          </div>
                        )}
                      </div>
                      {event.guestCount && event.guestCount > 2 && (
                        <div className="flex-shrink-0 text-right"><p className="text-xs text-ink-500 flex items-center gap-1"><Users size={11} strokeWidth={1.5} /> {event.guestCount}</p></div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
