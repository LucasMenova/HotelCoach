'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  Home, ClipboardList, Wrench, Package, DollarSign, Users, CheckSquare, BedDouble
} from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { motion } from 'framer-motion'

export default function MobileNav() {
  const pathname = usePathname()
  const { currentUser } = useAuth()
  const { t } = useTheme()

  if (!currentUser) return null

  const ownerItems = [
    { label: t('nav.home'), href: '/owner', icon: <Home size={20} strokeWidth={1.5} /> },
    { label: t('nav.approvals'), href: '/owner/approvals', icon: <CheckSquare size={20} strokeWidth={1.5} /> },
    { label: t('nav.financial'), href: '/owner/financial', icon: <DollarSign size={20} strokeWidth={1.5} /> },
  ]

  const managerItems = [
    { label: t('nav.dashboard'), href: '/manager', icon: <Home size={20} strokeWidth={1.5} /> },
    { label: t('nav.checklists'), href: '/manager/checklists', icon: <ClipboardList size={20} strokeWidth={1.5} /> },
    { label: t('nav.rooms'), href: '/manager/rooms', icon: <BedDouble size={20} strokeWidth={1.5} /> },
    { label: t('nav.maintenance'), href: '/manager/maintenance', icon: <Wrench size={20} strokeWidth={1.5} /> },
    { label: t('nav.inventory'), href: '/manager/inventory', icon: <Package size={20} strokeWidth={1.5} /> },
    { label: t('nav.staff'), href: '/manager/staff', icon: <Users size={20} strokeWidth={1.5} /> },
  ]

  const staffItems = [
    { label: t('nav.home'), href: '/staff', icon: <Home size={20} strokeWidth={1.5} /> },
    { label: t('staffDash.myTasks'), href: '/staff/tasks', icon: <CheckSquare size={20} strokeWidth={1.5} /> },
    { label: t('staffDash.tickets'), href: '/staff/tickets', icon: <Wrench size={20} strokeWidth={1.5} /> },
  ]

  const items = currentUser.role === 'owner' ? ownerItems
    : currentUser.role === 'manager' ? managerItems
    : staffItems

  return (
    <nav className="md:hidden fixed bottom-3 left-3 right-3 z-30 mh-dock safe-area-inset-bottom">
      <div className="flex items-center justify-around px-1.5 py-1.5">
        {items.map(item => {
          const active = pathname === item.href || (item.href !== '/manager' && item.href !== '/owner' && item.href !== '/staff' && pathname.startsWith(item.href))
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'relative flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-[18px] transition-colors',
                active ? 'text-ink-700 dark:text-bone-50' : 'text-ink-400 dark:text-bone-300'
              )}
            >
              {active ? (
                <motion.span
                  layoutId="mh-dock-pill"
                  aria-hidden
                  className="absolute inset-0 rounded-[18px] mh-nav-pill"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                />
              ) : null}
              <span className={cn('relative', active && 'text-sage-500 dark:text-sage-300')}>{item.icon}</span>
              <span className="relative text-[11px] font-medium">{item.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
