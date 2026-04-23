'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  Home, ClipboardList, Wrench, Package, DollarSign, Users, CheckSquare, BedDouble
} from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'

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
    <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-bone-200 z-30 safe-area-inset-bottom">
      <div className="flex items-center justify-around px-2 py-2">
        {items.map(item => {
          const active = pathname === item.href || (item.href !== '/manager' && item.href !== '/owner' && item.href !== '/staff' && pathname.startsWith(item.href))
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'flex flex-col items-center gap-1 px-3 py-1.5 rounded-lg transition-all',
                active ? 'text-sage-600' : 'text-ink-400'
              )}
            >
              {item.icon}
              <span className="text-xs font-medium">{item.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
