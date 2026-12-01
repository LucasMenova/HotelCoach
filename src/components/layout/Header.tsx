'use client'

/**
 * Header — topbar das telas autenticadas.
 *
 * No celular, ☰ abre o NavDrawer (busca + grupos), que lê a mesma fonte do
 * Sidebar e do dock (useNavItems). Este arquivo não declara rotas.
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { Menu } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { NotificationBell } from './NotificationBell'
import { NavDrawer } from './NavDrawer'

export default function Header({ title }: { title?: string }) {
  const { currentUser } = useAuth()
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const [showMobileMenu, setShowMobileMenu] = useState(false)
  const closeMenu = useCallback(() => setShowMobileMenu(false), [])

  return (
    <>
      <header className="h-16 mh-topbar flex items-center justify-between px-4 md:px-8 sticky top-0 z-20">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setShowMobileMenu(true)}
            aria-label={tt('nav.openMenu', 'Abrir menu')}
            aria-expanded={showMobileMenu}
            className="md:hidden p-2 -ml-2 rounded-full hover:bg-white/40 dark:hover:bg-white/5 text-ink-500 dark:text-bone-200"
          >
            <Menu size={20} strokeWidth={1.5} />
          </button>
          {title && (
            <h2 className="font-display text-[22px] tracking-[-0.02em] text-ink-700 dark:text-bone-50 hidden md:block animate-fade-in" key={title}>
              {title}
            </h2>
          )}
          {/* Mobile title */}
          <h2 className="font-display text-base text-ink-600 dark:text-bone-50 md:hidden truncate">{title || currentProperty.name}</h2>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Notification Bell — real-time via Supabase Realtime */}
          <NotificationBell />

          {/* User Avatar — click to go to settings */}
          {currentUser && (
            <Link
              href="/settings"
              className="flex items-center gap-2 pl-1 pr-3 py-1 rounded-full glass-subtle !border-transparent hover:!border-[var(--glass-border)] transition"
              title={t('nav.settings')}
            >
              {currentUser.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={currentUser.avatar} alt={currentUser.name} className="w-8 h-8 rounded-full object-cover" />
              ) : (
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-sage-400 to-ink-700 flex items-center justify-center text-bone-50 text-sm font-medium">
                  {currentUser.name.charAt(0)}
                </div>
              )}
              <span className="text-sm font-medium text-ink-600 dark:text-bone-100 hidden sm:block">{currentUser.name.split(' ')[0]}</span>
            </Link>
          )}
        </div>
      </header>

      <NavDrawer open={showMobileMenu} onClose={closeMenu} />
    </>
  )
}
