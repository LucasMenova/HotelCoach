'use client'

import Header from '@/components/layout/Header'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'
import { formatTime } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { Calendar, UtensilsCrossed, Plane, Car, Wrench, Sparkles, User, PartyPopper } from 'lucide-react'

const eventTypeIcons: Record<string, React.ReactNode> = {
  meal: <UtensilsCrossed size={14} strokeWidth={1.5} />,
  arrival: <Plane size={14} strokeWidth={1.5} />,
  departure: <Car size={14} strokeWidth={1.5} />,
  maintenance: <Wrench size={14} strokeWidth={1.5} />,
  wellness: <Sparkles size={14} strokeWidth={1.5} />,
  visit: <User size={14} strokeWidth={1.5} />,
  event: <PartyPopper size={14} strokeWidth={1.5} />,
}

const eventTypeKeys: Record<string, string> = {
  meal: 'schedule.meal', arrival: 'schedule.arrival', departure: 'schedule.departure',
  maintenance: 'schedule.maintenance', wellness: 'schedule.wellness', visit: 'schedule.visit', event: 'schedule.event',
}

export default function OwnerSchedulePage() {
  const { events: scheduleEvents } = useData()
  const { t } = useTheme()
  const { formatDate, toLocaleDate } = useLocalizedFormatters()
  const monthYear = toLocaleDate(new Date(), { month: 'long', year: 'numeric' })
  const monthYearLabel = monthYear.charAt(0).toUpperCase() + monthYear.slice(1)
  const sorted = [...scheduleEvents].sort((a, b) =>
    new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
  )

  const groupedByDate = sorted.reduce<Record<string, typeof scheduleEvents>>((acc, event) => {
    const key = formatDate(event.startTime)
    if (!acc[key]) acc[key] = []
    acc[key].push(event)
    return acc
  }, {})

  return (
    <div className="page-enter">
      <Header title={t('ownerSchedule.title')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">{t('ownerSchedule.title')}</h1>
            <p className="text-sm text-ink-400">{t('ownerSchedule.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2 bg-bone-100 rounded-xl px-3 py-2">
            <Calendar size={16} strokeWidth={1.5} className="text-ink-400" />
            <span className="text-sm text-ink-500">{monthYearLabel}</span>
          </div>
        </div>

        <div className="space-y-6">
          {Object.entries(groupedByDate).map(([date, events]) => (
            <div key={date}>
              <div className="flex items-center gap-3 mb-3">
                <h2 className="font-medium text-ink-500 text-sm">{date}</h2>
                <div className="flex-1 h-px bg-bone-200" />
              </div>
              <div className="space-y-2">
                {events.map(event => (
                  <div key={event.id} className="card-luxury p-4">
                    <div className="flex items-start gap-4">
                      <div className="flex-shrink-0 text-center min-w-[48px]">
                        <p className="text-lg font-medium text-ink-600">{formatTime(event.startTime)}</p>
                        {event.endTime && (
                          <p className="text-xs text-ink-400">{formatTime(event.endTime)}</p>
                        )}
                      </div>
                      <div
                        className="w-0.5 self-stretch rounded-full flex-shrink-0"
                        style={{ backgroundColor: event.color || '#93B09A', minHeight: '40px' }}
                      />
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-base">{eventTypeIcons[event.type]}</span>
                          <h3 className="font-medium text-ink-600 text-sm">{event.title}</h3>
                          <span className="text-xs text-ink-400 bg-bone-100 px-2 py-0.5 rounded-full">
                            {t(eventTypeKeys[event.type] || 'schedule.event')}
                          </span>
                        </div>
                        {event.description && (
                          <p className="text-xs text-ink-500">{event.description}</p>
                        )}
                        {event.guestCount && event.guestCount > 0 && (
                          <p className="text-xs text-sage-600 mt-1">
                            {event.guestCount} {event.guestCount === 1 ? 'pessoa' : 'pessoas'}
                          </p>
                        )}
                      </div>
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
