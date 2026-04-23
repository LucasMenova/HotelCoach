'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  Bell, Menu, X, Check, Home, ClipboardList, Wrench, Package,
  UtensilsCrossed, ShoppingCart, Users, Building, Calendar, DollarSign,
  Settings, CheckSquare, Truck, Heart, BarChart2, Star, LogOut,
  Clock, CircleCheck, BookOpen, FolderOpen, CalendarClock, Shield, BedDouble,
  CalendarCheck, Tag, UserCircle
} from 'lucide-react'
import { useData } from '@/contexts/DataContext'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { cn } from '@/lib/utils'
import { useLocalizedFormatters } from '@/lib/useLocalizedFormatters'
import { Logo } from './Logo'

const notifIconMap: Record<string, React.ReactNode> = {
  restock: <Package size={16} strokeWidth={1.5} />,
  approval: <DollarSign size={16} strokeWidth={1.5} />,
  checklist: <CircleCheck size={16} strokeWidth={1.5} />,
  ticket: <Wrench size={16} strokeWidth={1.5} />,
  arrival: <Home size={16} strokeWidth={1.5} />,
  maintenance: <Wrench size={16} strokeWidth={1.5} />,
  overdue: <Clock size={16} strokeWidth={1.5} />,
}

export default function Header({ title }: { title?: string }) {
  // Notifications live in DataContext (DB-backed, property-scoped). Derive
  // unreadCount + expose the same API shape the rest of the header used to
  // get from the old NotificationContext.
  const {
    notifications,
    markNotificationRead: markAsRead,
    markAllNotificationsRead: markAllAsRead,
  } = useData()
  const unreadCount = notifications.filter((n) => !n.read).length
  const { currentUser, logout } = useAuth()
  const { t } = useTheme()
  const { currentProperty, allProperties, switchProperty } = useProperty()
  const { formatRelative } = useLocalizedFormatters()
  const [showNotifications, setShowNotifications] = useState(false)
  const [showMobileMenu, setShowMobileMenu] = useState(false)
  const pathname = usePathname()

  const userNotifications = notifications.filter(n => {
    if (!currentUser) return false
    if (typeof n.recipientRole === 'string') return n.recipientRole === currentUser.role
    return n.recipientRole.includes(currentUser.role)
  }).slice(0, 10)

  const ownerNav = [
    { label: t('nav.home'), href: '/owner', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: t('nav.approvals'), href: '/owner/approvals', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: t('nav.financial'), href: '/owner/financial', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: t('nav.schedule'), href: '/owner/schedule', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: t('nav.audit'), href: '/admin/audit', icon: <Shield size={18} strokeWidth={1.5} /> },
  ]

  const managerNav = [
    { label: t('nav.dashboard'), href: '/manager', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: t('nav.today'), href: '/manager/today', icon: <Clock size={18} strokeWidth={1.5} /> },
    { label: t('nav.reservations'), href: '/manager/reservations', icon: <CalendarCheck size={18} strokeWidth={1.5} /> },
    { label: t('nav.rooms'), href: '/manager/rooms', icon: <BedDouble size={18} strokeWidth={1.5} /> },
    { label: t('nav.rates'), href: '/manager/rates', icon: <Tag size={18} strokeWidth={1.5} /> },
    { label: t('nav.guests'), href: '/manager/guests', icon: <UserCircle size={18} strokeWidth={1.5} /> },
    { label: t('nav.checklists'), href: '/manager/checklists', icon: <ClipboardList size={18} strokeWidth={1.5} /> },
    { label: t('nav.tasks'), href: '/manager/tasks', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: t('nav.timeline'), href: '/manager/timeline', icon: <CalendarClock size={18} strokeWidth={1.5} /> },
    { label: t('nav.maintenance'), href: '/manager/maintenance', icon: <Wrench size={18} strokeWidth={1.5} /> },
    { label: t('nav.inventory'), href: '/manager/inventory', icon: <Package size={18} strokeWidth={1.5} /> },
    { label: t('nav.shopping'), href: '/manager/shopping', icon: <ShoppingCart size={18} strokeWidth={1.5} /> },
    { label: t('nav.deliveries'), href: '/manager/deliveries', icon: <Package size={18} strokeWidth={1.5} /> },
    { label: t('nav.suppliers'), href: '/manager/suppliers', icon: <Truck size={18} strokeWidth={1.5} /> },
    { label: t('nav.staff'), href: '/manager/staff', icon: <Users size={18} strokeWidth={1.5} /> },
    { label: t('nav.cashClose'), href: '/manager/cash-close', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: t('nav.financial'), href: '/manager/financial', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: t('nav.schedule'), href: '/manager/schedule', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: t('nav.reports'), href: '/manager/reports', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: t('nav.documents'), href: '/manager/documents', icon: <FolderOpen size={18} strokeWidth={1.5} /> },
  ]

  const staffNav = [
    { label: t('nav.home'), href: '/staff', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: t('staffDash.myTasks'), href: '/staff/tasks', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: t('staffDash.tickets'), href: '/staff/tickets', icon: <Wrench size={18} strokeWidth={1.5} /> },
  ]

  const navItems = currentUser?.role === 'owner' ? ownerNav
    : currentUser?.role === 'manager' ? managerNav
    : staffNav

  const roleLabel = currentUser?.role ? t(`role.${currentUser.role}`) : ''

  return (
    <>
      <header className="h-14 bg-cc-surface dark:bg-ink-700 border-b border-cc-border dark:border-ink-500 flex items-center justify-between px-4 md:px-8 sticky top-0 z-20 backdrop-blur-[2px]">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setShowMobileMenu(true)}
            className="md:hidden p-2 -ml-2 rounded-lg hover:bg-bone-50 dark:hover:bg-ink-500/50 text-ink-500 dark:text-bone-200"
          >
            <Menu size={20} strokeWidth={1.5} />
          </button>
          {title && (
            <h2 className="font-display text-lg text-ink-600 dark:text-bone-50 hidden md:block">{title}</h2>
          )}
          {/* Mobile title */}
          <h2 className="font-display text-base text-ink-600 dark:text-bone-50 md:hidden truncate">
            {title || currentProperty.name}
          </h2>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Notification Bell */}
          <div className="relative">
            <button
              onClick={() => setShowNotifications(!showNotifications)}
              className="relative p-2 rounded-lg hover:bg-bone-50 dark:hover:bg-ink-500/50 text-ink-500 dark:text-bone-200 transition-colors"
            >
              <Bell size={18} strokeWidth={1.5} />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 w-4 h-4 bg-status-red text-white text-[10px] rounded-full flex items-center justify-center font-medium">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {showNotifications && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowNotifications(false)} />
                <div className="fixed md:absolute left-2 right-2 md:left-auto md:right-0 top-14 md:top-full md:mt-2 md:w-96 bg-white rounded-xl shadow-luxury-lg border border-bone-200 z-50 overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-bone-100">
                    <h3 className="font-medium text-ink-600 text-sm">{t('notif.title')}</h3>
                    <div className="flex items-center gap-2">
                      {unreadCount > 0 && (
                        <button
                          onClick={markAllAsRead}
                          className="text-xs text-sage-500 hover:text-sage-600 flex items-center gap-1"
                        >
                          <Check size={12} strokeWidth={1.5} />
                          {t('notif.markAllRead')}
                        </button>
                      )}
                      <button onClick={() => setShowNotifications(false)} className="p-1 hover:bg-bone-50 rounded">
                        <X size={14} strokeWidth={1.5} className="text-ink-400" />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-bone-50">
                    {userNotifications.length === 0 ? (
                      <div className="px-4 py-8 text-center">
                        <Bell size={24} strokeWidth={1.5} className="mx-auto text-ink-200 mb-2" />
                        <p className="text-sm text-ink-400">{t('notif.noNotifications')}</p>
                      </div>
                    ) : userNotifications.map(n => (
                      <button
                        key={n.id}
                        onClick={() => markAsRead(n.id)}
                        className={cn(
                          'w-full text-left px-4 py-3 hover:bg-bone-50 transition-colors',
                          !n.read && 'bg-sage-50/50'
                        )}
                      >
                        <div className="flex items-start gap-3">
                          <span className="text-ink-400 mt-0.5 flex-shrink-0">
                            {notifIconMap[n.type] || <Bell size={16} strokeWidth={1.5} />}
                        </span>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <p className={cn('text-sm font-medium text-ink-600 truncate', !n.read && 'text-ink-700')}>
                                {n.title}
                              </p>
                              {!n.read && (
                                <span className="w-2 h-2 bg-sage-500 rounded-full flex-shrink-0" />
                              )}
                            </div>
                            <p className="text-xs text-ink-400 mt-0.5 line-clamp-2">{n.message}</p>
                            <p className="text-xs text-ink-300 mt-1">{formatRelative(n.createdAt)}</p>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* User Avatar — click to go to settings */}
          {currentUser && (
            <Link
              href="/settings"
              className="flex items-center gap-2 pl-2 border-l border-bone-200 hover:opacity-80 transition-opacity"
              title={t('nav.settings')}
            >
              {currentUser.avatar ? (
                <img src={currentUser.avatar} alt={currentUser.name} className="w-8 h-8 rounded-full object-cover" />
              ) : (
                <div className="w-8 h-8 rounded-full bg-sage-500 flex items-center justify-center text-white text-sm font-medium">
                  {currentUser.name.charAt(0)}
                </div>
              )}
              <span className="text-sm font-medium text-ink-500 dark:text-bone-100 hidden sm:block">
                {currentUser.name.split(' ')[0]}
              </span>
            </Link>
          )}
        </div>
      </header>

      {/* Mobile Drawer Menu — brand v2 light */}
      {showMobileMenu && (
        <div className="fixed inset-0 z-50 md:hidden">
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-ink-700/40 backdrop-blur-[2px]"
            onClick={() => setShowMobileMenu(false)}
          />

          {/* Drawer */}
          <aside className="absolute left-0 top-0 bottom-0 w-72 bg-bone-50 border-r border-cc-border flex flex-col animate-slide-in-left overflow-y-auto">
            {/* Brand + close */}
            <div className="px-4 pt-5 pb-4 border-b border-cc-border flex items-center justify-between">
              <Logo size="sm" subtitle={roleLabel || t('app.name')} />
              <button
                onClick={() => setShowMobileMenu(false)}
                className="p-1.5 rounded-cc-md hover:bg-bone-100 text-ink-400"
              >
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            {/* Property Switcher */}
            <div className="px-3 pt-3 pb-3 border-b border-cc-border">
              <p className="cc-kicker px-2 mb-2">propriedades</p>
              <div className="space-y-1">
                {allProperties.map((prop) => (
                  <button
                    key={prop.id}
                    onClick={() => switchProperty(prop.id)}
                    className={cn(
                      'w-full flex items-center gap-2.5 px-2 py-2 rounded-cc-md text-left transition duration-cc-fast',
                      prop.id === currentProperty.id
                        ? 'bg-sage-50 text-sage-600'
                        : 'text-ink-400 hover:bg-bone-100 hover:text-ink-600',
                    )}
                  >
                    <img
                      src={prop.photoUrl}
                      alt={prop.name}
                      className="w-8 h-8 rounded-cc-sm object-cover flex-shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium truncate">{prop.name}</p>
                      <p className="text-[10px] opacity-70 truncate">{prop.location}</p>
                    </div>
                    {prop.id === currentProperty.id ? (
                      <div className="w-1.5 h-1.5 rounded-full bg-sage-500 flex-shrink-0" />
                    ) : null}
                  </button>
                ))}
              </div>
            </div>

            {/* User */}
            {currentUser && (
              <div className="px-4 py-4 border-b border-cc-border">
                <div className="flex items-center gap-3">
                  {currentUser.avatar ? (
                    <img
                      src={currentUser.avatar}
                      alt={currentUser.name}
                      className="w-10 h-10 rounded-full object-cover ring-2 ring-sage-200"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-sage-500 flex items-center justify-center text-white text-sm font-medium">
                      {currentUser.name.charAt(0)}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-ink-600 text-sm font-medium truncate">{currentUser.name}</p>
                    <p className="text-ink-300 text-xs">{roleLabel}</p>
                  </div>
                </div>
              </div>
            )}

            {/* Nav */}
            <nav className="flex-1 px-3 py-3 space-y-0.5 overflow-y-auto">
              {navItems.map((item) => {
                const active =
                  pathname === item.href ||
                  (item.href !== '/manager' &&
                    item.href !== '/owner' &&
                    item.href !== '/staff' &&
                    pathname.startsWith(item.href))
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setShowMobileMenu(false)}
                    className={cn(
                      'flex items-center gap-3 px-3 py-2.5 rounded-cc-md text-sm font-medium',
                      'transition duration-cc-fast ease-cc-out',
                      active
                        ? 'bg-sage-50 text-sage-600'
                        : 'text-ink-400 hover:text-ink-600 hover:bg-bone-100',
                    )}
                  >
                    <span
                      className={cn(
                        'flex-shrink-0',
                        active ? 'text-sage-500' : 'text-ink-300',
                      )}
                    >
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </Link>
                )
              })}
            </nav>

            {/* Footer */}
            <div className="px-3 py-3 border-t border-cc-border space-y-0.5">
              <Link
                href="/settings"
                onClick={() => setShowMobileMenu(false)}
                className="flex items-center gap-3 px-3 py-2.5 rounded-cc-md text-sm font-medium text-ink-400 hover:text-ink-600 hover:bg-bone-100 transition duration-cc-fast"
              >
                <Settings size={18} strokeWidth={1.5} className="text-ink-300" />
                <span>{t('nav.settings')}</span>
              </Link>
              <button
                onClick={() => {
                  logout()
                  setShowMobileMenu(false)
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-cc-md text-sm font-medium text-ink-400 hover:text-ink-600 hover:bg-bone-100 transition duration-cc-fast"
              >
                <LogOut size={18} strokeWidth={1.5} className="text-ink-300" />
                <span>{t('nav.logout')}</span>
              </button>
            </div>
          </aside>
        </div>
      )}
    </>
  )
}
