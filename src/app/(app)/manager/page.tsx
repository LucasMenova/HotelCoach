'use client'

import Link from 'next/link'
import Header from '@/components/layout/Header'
import { PmsKpis } from '@/components/dashboard/PmsKpis'
import { QuickStats } from '@/components/dashboard/QuickStats'
import { StatusBadge, SemaphoreDot } from '@/components/shared/StatusBadge'
import { formatTime } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { ChevronRight, AlertTriangle, Clock, Package, Users, ClipboardList, Wrench } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useData } from '@/contexts/DataContext'
import { useTheme } from '@/contexts/ThemeContext'

export default function ManagerDashboard() {
  const { currentUser } = useAuth()
  const { checklists: checklistExecutions, tickets: maintenanceTickets, inventory: inventoryItems, staff: staffMembers, events: scheduleEvents } = useData()
  const { t } = useTheme()
  const { formatRelative, toLocaleDate } = useLocalizedFormatters()
  const hour = new Date().getHours()
  const greeting = hour < 12 ? t('greeting.morning') : hour < 18 ? t('greeting.afternoon') : t('greeting.evening')
  const firstName = currentUser?.name.split(' ')[0] || 'Fernanda'

  // Stats
  const totalTasks = checklistExecutions.length
  const completedTasks = checklistExecutions.filter(c => c.status === 'completed').length
  const overdueTasks = checklistExecutions.filter(c => c.status === 'overdue').length
  const openTickets = maintenanceTickets.filter(t => t.status !== 'resolved').length
  const lowStockItems = inventoryItems.filter(i => i.status === 'low' || i.status === 'critical').length
  const onDutyStaff = staffMembers.filter(s => s.onDuty).length

  const alerts = [
    ...inventoryItems.filter(i => i.status === 'critical').map(i => ({
      type: 'critical' as const,
      message: `${t('manager.criticalStock')}: ${i.name} (${i.currentQuantity} ${i.unit})`,
      link: '/manager/inventory',
      icon: <Package size={16} strokeWidth={1.5} />,
    })),
    ...checklistExecutions.filter(c => c.status === 'overdue').map(c => ({
      type: 'high' as const,
      message: `${t('manager.overdueChecklist')}: ${c.templateName} — ${c.assignedToName}`,
      link: '/manager/checklists',
      icon: <Clock size={16} strokeWidth={1.5} />,
    })),
    ...maintenanceTickets.filter(tk => tk.priority === 'high' && tk.status !== 'resolved').map(tk => ({
      type: 'high' as const,
      message: `${t('manager.urgentTicket')}: ${tk.title}`,
      link: `/manager/maintenance/${tk.id}`,
      icon: <Wrench size={16} strokeWidth={1.5} />,
    })),
  ]

  const todayEvents = scheduleEvents.filter(e => {
    const today = new Date()
    const eventDate = new Date(e.startTime)
    return eventDate.getDate() === today.getDate() && eventDate.getMonth() === today.getMonth()
  }).sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())

  return (
    <div className="page-enter">
      <Header />
      <div className="px-6 md:px-10 lg:px-16 py-8 max-w-[1440px] mx-auto space-y-8">

        {/* Greeting */}
        <div>
          <p className="text-ink-400 text-sm mb-1">{toLocaleDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1 className="font-display text-2xl text-ink-700">{greeting}, {firstName}</h1>
          <p className="text-sm text-ink-500 mt-1">
            {totalTasks} {t('manager.tasksToday')} · {completedTasks} {t('manager.completedTasks')}{overdueTasks > 0 ? ` · ${overdueTasks} ${overdueTasks > 1 ? t('manager.overdueMultiple') : t('manager.overdueTasks')}` : ''}
          </p>
        </div>

        {/* PMS KPIs — occupancy, arrivals/departures, outstanding, ADR/RevPAR */}
        <PmsKpis />

        {/* Quick Stats */}
        <QuickStats stats={[
          { label: t('manager.checklists'), value: `${completedTasks}/${totalTasks}`, sublabel: t('manager.completedToday'), color: completedTasks === totalTasks ? 'green' : 'default', href: '/manager/checklists', icon: <ClipboardList size={20} strokeWidth={1.5} /> },
          { label: t('manager.openTickets'), value: openTickets, color: openTickets > 2 ? 'yellow' : 'green', href: '/manager/maintenance', icon: <Wrench size={20} strokeWidth={1.5} /> },
          { label: t('manager.stockAlerts'), value: lowStockItems, color: lowStockItems > 0 ? 'yellow' : 'green', href: '/manager/inventory', icon: <Package size={20} strokeWidth={1.5} /> },
          { label: t('manager.onDuty'), value: `${onDutyStaff}/${staffMembers.length}`, color: 'default', href: '/manager/staff', icon: <Users size={20} strokeWidth={1.5} /> },
        ]} />

        {/* Alerts */}
        {alerts.length > 0 && (
          <section>
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle size={16} strokeWidth={1.5} className="text-clay-300" />
              <h2 className="font-display text-lg text-ink-600">{t('manager.attention')}</h2>
            </div>
            <div className="space-y-2">
              {alerts.map((alert, i) => (
                <Link key={i} href={alert.link} className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-sm transition-colors hover:shadow-luxury ${
                  alert.type === 'critical'
                    ? 'bg-status-alert-soft border-status-alert-border text-red-800 hover:bg-status-alert-soft'
                    : 'bg-status-attention-soft border-status-attention-border text-amber-800 hover:bg-status-attention-soft'
                }`}>
                  <span className="flex-shrink-0">{alert.icon}</span>
                  <span className="flex-1">{alert.message}</span>
                  <ChevronRight size={14} strokeWidth={1.5} className="flex-shrink-0" />
                </Link>
              ))}
            </div>
          </section>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Checklists Today */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-lg text-ink-600">{t('manager.checklistsToday')}</h2>
              <Link href="/manager/checklists" className="text-xs text-sage-500 hover:text-sage-600 flex items-center gap-1">
                {t('viewAll')} <ChevronRight size={12} strokeWidth={1.5} />
              </Link>
            </div>
            <div className="space-y-2">
              {checklistExecutions.map(exec => (
                <Link key={exec.id} href={`/manager/checklists/${exec.id}`} className="card-luxury p-4 flex items-center gap-3 hover:shadow-luxury-md transition-shadow">
                  <SemaphoreDot
                    status={exec.status === 'completed' ? 'green' : exec.status === 'overdue' ? 'red' : exec.status === 'in_progress' ? 'yellow' : 'yellow'}
                    size="md"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-ink-600 truncate">{exec.templateName}</p>
                    <p className="text-xs text-ink-400 mt-0.5">{exec.assignedToName} · {exec.area}</p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-sm font-medium text-ink-600">{exec.completionPercentage}%</p>
                    <StatusBadge status={exec.status} size="sm" />
                  </div>
                </Link>
              ))}
            </div>
          </section>

          {/* Right column */}
          <div className="space-y-6">
            {/* Today's Schedule */}
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-display text-lg text-ink-600">{t('manager.scheduleToday')}</h2>
                <Link href="/manager/schedule" className="text-xs text-sage-500 hover:text-sage-600 flex items-center gap-1">
                  {t('manager.viewSchedule')} <ChevronRight size={12} strokeWidth={1.5} />
                </Link>
              </div>
              <div className="space-y-2">
                {todayEvents.length === 0 ? (
                  <div className="card-luxury p-4 text-center">
                    <p className="text-sm text-ink-400">{t('manager.noEventsToday')}</p>
                  </div>
                ) : todayEvents.map(event => (
                  <div key={event.id} className="card-luxury p-3 flex items-center gap-3">
                    <div className="flex-shrink-0 w-14 text-center">
                      <p className="text-xs font-medium text-ink-500">{formatTime(event.startTime)}</p>
                    </div>
                    <div className="w-0.5 h-8 rounded-full flex-shrink-0" style={{ backgroundColor: event.color || '#93B09A' }} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-ink-600 truncate">{event.title}</p>
                      {event.guestCount && event.guestCount > 2 && (
                        <p className="text-xs text-ink-400">{event.guestCount} {t('manager.people')}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Staff on Duty */}
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-display text-lg text-ink-600">{t('staff.team')}</h2>
                <Link href="/manager/staff" className="text-xs text-sage-500 hover:text-sage-600 flex items-center gap-1">
                  {t('manager.viewTeam')} <ChevronRight size={12} strokeWidth={1.5} />
                </Link>
              </div>
              <div className="card-luxury divide-y divide-bone-100">
                {staffMembers.slice(0, 5).map(staff => (
                  <div key={staff.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="relative flex-shrink-0">
                      <div className="w-8 h-8 rounded-full bg-bone-200 flex items-center justify-center text-sm font-medium text-ink-500">
                        {staff.name.charAt(0)}
                      </div>
                      <span className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-white ${staff.onDuty ? 'bg-status-green' : 'bg-ink-300'}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-ink-600 truncate">{staff.name.split(' ')[0]}</p>
                      <p className="text-xs text-ink-400">{staff.onDuty ? t('manager.onDutyLabel') : t('manager.offDutyLabel')}</p>
                    </div>
                    {staff.onDuty && (
                      <div className="text-right">
                        <p className="text-xs text-ink-500">{staff.tasksCompleted}/{staff.tasksToday}</p>
                        <p className="text-xs text-ink-300">{t('staff.tasks').toLowerCase()}</p>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>

        {/* Open Tickets */}
        {openTickets > 0 && (
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-lg text-ink-600">{t('manager.openTicketsSection')}</h2>
              <Link href="/manager/maintenance" className="text-xs text-sage-500 hover:text-sage-600 flex items-center gap-1">
                {t('viewAll')} <ChevronRight size={12} strokeWidth={1.5} />
              </Link>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {maintenanceTickets.filter(t => t.status !== 'resolved').map(ticket => (
                <Link key={ticket.id} href={`/manager/maintenance/${ticket.id}`} className="card-luxury p-4 flex items-start gap-3 hover:shadow-luxury-md transition-shadow">
                  {ticket.photoUrl ? (
                    <img src={ticket.photoUrl} alt={ticket.title} className="w-14 h-14 rounded-lg object-cover flex-shrink-0" />
                  ) : (
                    <div className="w-14 h-14 rounded-lg bg-bone-100 flex items-center justify-center flex-shrink-0">
                      <Wrench size={18} strokeWidth={1.5} className="text-ink-300" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-ink-600 line-clamp-2">{ticket.title}</p>
                    <p className="text-xs text-ink-400 mt-1">{ticket.area} · {formatRelative(ticket.createdAt)}</p>
                    <StatusBadge status={ticket.priority} type="priority" size="sm" className="mt-1.5" />
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
