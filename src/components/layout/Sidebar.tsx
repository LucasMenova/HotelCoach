'use client'

// Sidebar — brand v2 (light).
// Was: dark chrome (bg-ink-600, white-on-ink). Now: bone-50 surface with
// ink text and sage-500 active state. Matches the admin app's sidebar
// treatment and the brand book §2 "editorial, calmo, disciplinado".
//
// Structure is unchanged from v1 — property switcher, user row, nav
// items grouped by role, footer with language + theme. Only tokens +
// Logo swap + emoji removal.

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LogOut, ChevronDown, Globe, Sun, Moon } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme, languageLabels, type Language } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { Logo } from './Logo'
import { SidebarSearch } from './CommandPalette'
import { useNavItems, type NavItem } from './useNavItems'

function NavLink({ item }: { item: NavItem }) {
  const pathname = usePathname()
  const active =
    pathname === item.href ||
    (item.href !== '/manager' &&
      item.href !== '/owner' &&
      item.href !== '/staff' &&
      pathname.startsWith(item.href))

  return (
    <Link
      href={item.href}
      className={cn(
        'relative flex items-center gap-3 px-3 py-2.5 rounded-cc-md text-sm font-medium',
        'transition duration-cc-fast ease-cc-out',
        active
          ? 'bg-white dark:bg-sage-500/20 text-sage-600 dark:text-sage-200 shadow-cc-xs'
          : 'text-ink-400 dark:text-bone-300 hover:text-ink-600 dark:hover:text-bone-50 hover:bg-white/60 dark:hover:bg-ink-500/50',
      )}
    >
      {active ? (
        <span
          aria-hidden
          className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-sage-500 dark:bg-sage-300"
        />
      ) : null}
      <span className={cn('flex-shrink-0', active ? 'text-sage-500 dark:text-sage-200' : 'text-ink-300 dark:text-bone-400')}>
        {item.icon}
      </span>
      <span className="flex-1">{item.label}</span>
      {item.badge && item.badge > 0 ? (
        <span className="cc-badge-alert">{item.badge}</span>
      ) : null}
    </Link>
  )
}

// _legacy_useNavItems_DEPRECATED removido em 2026-05-05.
// Fonte de verdade: ./useNavItems.tsx (agora usando tt() pra fallback PT-BR
// quando key falta — corrige sidebar mostrando PT misturado com EN/ES).

export default function Sidebar() {
  const { currentUser, logout } = useAuth()
  const { t, theme, toggleTheme, language, setLanguage } = useTheme()
  const { ownerNav, managerNav, staffNav } = useNavItems()
  const [showLangPicker, setShowLangPicker] = useState(false)
  const langShort: Record<Language, string> = { 'pt-BR': 'PT', en: 'EN', es: 'ES' }

  if (!currentUser) return null

  const navItems =
    currentUser.role === 'owner' ? ownerNav : currentUser.role === 'manager' ? managerNav : staffNav

  const roleLabel = t(`role.${currentUser.role}`)

  return (
    <aside className="hidden md:flex flex-col w-64 h-screen bg-sage-50 dark:bg-ink-600 border-r border-cc-border dark:border-ink-500 fixed left-0 top-0 z-30">
      {/* Brand lockup — descritor "Hotels" diferencia da solução residencial.
          Single-tenant: cada hotel só vê seus próprios dados, sem switcher. */}
      <div className="h-20 flex items-center px-5 border-b border-cc-border dark:border-ink-500 shrink-0">
        <Logo size="md" descriptor="Hotels" />
      </div>

      {/* Busca de módulos com dropdown inline */}
      <div className="px-3 pt-3 shrink-0">
        <SidebarSearch />
      </div>

      {/* Nav (ocupa o meio inteiro) */}
      <nav className="flex-1 px-3 py-3 overflow-y-auto space-y-0.5">
        {navItems.map((item) => (
          <NavLink key={item.href} item={item} />
        ))}
      </nav>

      {/* Footer — user card + controles compactos */}
      <div className="px-3 py-3 border-t border-cc-border dark:border-ink-500 space-y-0.5">

        {/* User card — discreto, leva pro /settings ao clicar */}
        <Link
          href="/settings"
          className="flex items-center gap-3 px-2 py-2 rounded-cc-md hover:bg-bone-100 dark:hover:bg-ink-500/50 transition duration-cc-fast mb-1"
        >
          {currentUser.avatar ? (
            <img
              src={currentUser.avatar}
              alt={currentUser.name}
              className="w-8 h-8 rounded-full object-cover ring-1 ring-sage-200 shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-sage-500 flex items-center justify-center text-white text-xs font-medium shrink-0">
              {currentUser.name.charAt(0)}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <p className="text-ink-700 dark:text-bone-50 text-sm font-medium truncate leading-tight">
              {currentUser.name.split(' ')[0]}
            </p>
            <p className="text-ink-400 dark:text-bone-300 text-[11px] leading-tight">{roleLabel}</p>
          </div>
        </Link>

        <div className="relative flex items-center gap-2 mb-1 px-1">
          <button
            onClick={() => setShowLangPicker(!showLangPicker)}
            className="flex-1 flex items-center gap-2 px-2.5 py-2 rounded-cc-md text-xs font-medium text-ink-400 dark:text-bone-300 hover:text-ink-600 dark:hover:text-bone-50 hover:bg-bone-100 dark:hover:bg-ink-500/50 transition duration-cc-fast"
            aria-label="Language"
          >
            <Globe size={14} strokeWidth={1.5} className="text-ink-300 dark:text-bone-400 flex-shrink-0" />
            <span className="flex-1 text-left">{langShort[language]}</span>
            <ChevronDown
              size={12}
              strokeWidth={1.5}
              className={cn(
                'text-ink-300 dark:text-bone-400 transition duration-cc-fast',
                showLangPicker && 'rotate-180',
              )}
            />
          </button>
          <button
            onClick={toggleTheme}
            className="p-2 rounded-cc-md text-ink-400 dark:text-bone-300 hover:text-ink-600 dark:hover:text-bone-50 hover:bg-bone-100 dark:hover:bg-ink-500/50 transition duration-cc-fast"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
          >
            {theme === 'dark' ? (
              <Sun size={16} strokeWidth={1.5} />
            ) : (
              <Moon size={16} strokeWidth={1.5} />
            )}
          </button>

          {showLangPicker && (
            <div className="absolute bottom-full left-0 right-0 mb-2 bg-white dark:bg-ink-600 border border-cc-border dark:border-ink-500 rounded-cc-md shadow-cc-md overflow-hidden z-40">
              {(Object.keys(languageLabels) as Language[]).map((lang) => (
                <button
                  key={lang}
                  onClick={() => {
                    setLanguage(lang)
                    setShowLangPicker(false)
                  }}
                  className={cn(
                    'w-full flex items-center gap-2 px-3 py-2 text-xs text-left transition duration-cc-fast',
                    lang === language
                      ? 'bg-sage-50 dark:bg-sage-500/20 text-sage-600 dark:text-sage-200'
                      : 'text-ink-400 dark:text-bone-300 hover:bg-bone-100 dark:hover:bg-ink-500/50 hover:text-ink-600 dark:hover:text-bone-50',
                  )}
                >
                  <span className="font-medium w-6">{langShort[lang]}</span>
                  <span className="flex-1">{languageLabels[lang]}</span>
                  {lang === language ? (
                    <div className="w-1.5 h-1.5 rounded-full bg-sage-500 flex-shrink-0" />
                  ) : null}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          onClick={logout}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-cc-md text-sm font-medium text-ink-400 dark:text-bone-300 hover:text-ink-600 dark:hover:text-bone-50 hover:bg-bone-100 dark:hover:bg-ink-500/50 transition duration-cc-fast"
        >
          <LogOut size={18} strokeWidth={1.5} className="text-ink-300 dark:text-bone-400" />
          <span>{t('nav.logout')}</span>
        </button>
      </div>
    </aside>
  )
}
