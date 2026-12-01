'use client'

// Sidebar — Mobius Hotel · trilho de vidro flutuante.
// Painel liquid glass destacado da borda (12px), indicador ativo que
// desliza entre os itens (Framer Motion layoutId) e ponto ember no item
// atual. Estrutura (busca, nav por role, usuário, idioma/tema) mantida.

import { useState } from 'react'
import { motion } from 'framer-motion'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LogOut, ChevronDown, Globe, Sun, Moon, Sparkles } from 'lucide-react'
import { useFx } from '@/components/fx/FxProvider'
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
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group relative flex items-center gap-3 px-3 py-2.5 rounded-full text-[13.5px] font-medium',
        'transition-colors duration-mh-fast ease-mh',
        active
          ? 'text-ink-700 dark:text-bone-50'
          : 'text-ink-400 dark:text-bone-300 hover:text-ink-700 dark:hover:text-bone-50',
      )}
    >
      {active ? (
        <motion.span
          layoutId="mh-nav-pill"
          aria-hidden
          className="absolute inset-0 rounded-full mh-nav-pill"
          transition={{ type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
        />
      ) : (
        <span
          aria-hidden
          className="absolute inset-0 rounded-full opacity-0 transition-opacity duration-mh-fast group-hover:opacity-100 mh-nav-hover"
        />
      )}
      <span
        className={cn(
          'relative flex-shrink-0 transition-transform duration-mh-base ease-mh-spring group-hover:scale-110',
          active ? 'text-sage-500 dark:text-sage-300' : 'text-ink-300 dark:text-bone-400',
        )}
      >
        {item.icon}
      </span>
      <span className="relative flex-1 truncate">{item.label}</span>
      {item.badge && item.badge > 0 ? (
        <span className="relative cc-badge-alert">{item.badge}</span>
      ) : active ? (
        <span aria-hidden className="relative h-1.5 w-1.5 rounded-full bg-clay-400 shadow-[0_0_10px_rgba(217,98,28,0.8)]" />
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
  const { preference, setPreference } = useFx()
  const [showLangPicker, setShowLangPicker] = useState(false)
  const langShort: Record<Language, string> = { 'pt-BR': 'PT', en: 'EN', es: 'ES' }

  if (!currentUser) return null

  const navItems =
    currentUser.role === 'owner' ? ownerNav : currentUser.role === 'manager' ? managerNav : staffNav

  const roleLabel = t(`role.${currentUser.role}`)

  return (
    <aside className="hidden md:flex flex-col w-[232px] fixed left-3 top-3 bottom-3 z-30 mh-rail">
      {/* Lockup Möbius Hotel — single-tenant, sem switcher. */}
      <div className="h-[76px] flex items-center px-5 shrink-0">
        <Link href="/" aria-label="Mobius Hotel" className="rounded-full">
          <Logo size="md" descriptor="Hotel" animated />
        </Link>
      </div>
      <div className="mx-5 cc-rule" />

      {/* Busca de módulos com dropdown inline */}
      <div className="px-3 pt-3 shrink-0">
        <SidebarSearch />
      </div>

      {/* Nav (ocupa o meio inteiro) */}
      <nav className="flex-1 px-2.5 py-3 overflow-y-auto space-y-0.5">
        {navItems.map((item) => (
          <NavLink key={item.href} item={item} />
        ))}
      </nav>

      {/* Footer — user card + controles compactos */}
      <div className="mx-5 cc-rule" />
      <div className="px-2.5 py-3 space-y-0.5">

        {/* User card — discreto, leva pro /settings ao clicar */}
        <Link
          href="/settings"
          className="flex items-center gap-3 px-2 py-2 rounded-full hover:bg-white/40 dark:hover:bg-white/5 transition duration-cc-fast mb-1"
        >
          {currentUser.avatar ? (
            <img
              src={currentUser.avatar}
              alt={currentUser.name}
              className="w-8 h-8 rounded-full object-cover ring-1 ring-sage-200 shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-sage-400 to-ink-700 flex items-center justify-center text-bone-50 text-xs font-medium shrink-0 ring-1 ring-white/50">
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
            className="flex-1 flex items-center gap-2 px-2.5 py-2 rounded-full text-xs font-medium text-ink-400 dark:text-bone-300 hover:text-ink-600 dark:hover:text-bone-50 hover:bg-bone-100 dark:hover:bg-ink-500/50 transition duration-cc-fast"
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
            onClick={() => setPreference(preference === 'lite' ? 'full' : 'lite')}
            className={cn(
              'p-2 rounded-full transition duration-cc-fast hover:bg-white/40 dark:hover:bg-white/5',
              preference === 'lite' ? 'text-ink-300 dark:text-bone-400' : 'text-clay-500 dark:text-clay-300',
            )}
            aria-label={preference === 'lite' ? 'Ativar efeitos visuais completos' : 'Usar efeitos visuais leves'}
            title={preference === 'lite' ? 'Efeitos leves' : 'Efeitos completos'}
          >
            <Sparkles size={16} strokeWidth={1.5} />
          </button>
          <button
            onClick={toggleTheme}
            className="p-2 rounded-full text-ink-400 dark:text-bone-300 hover:text-ink-600 dark:hover:text-bone-50 hover:bg-bone-100 dark:hover:bg-ink-500/50 transition duration-cc-fast"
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
            <div className="absolute bottom-full left-0 right-0 mb-2 glass-strong overflow-hidden z-40 animate-scale-in">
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
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-full text-sm font-medium text-ink-400 dark:text-bone-300 hover:text-ink-600 dark:hover:text-bone-50 hover:bg-bone-100 dark:hover:bg-ink-500/50 transition duration-cc-fast"
        >
          <LogOut size={18} strokeWidth={1.5} className="text-ink-300 dark:text-bone-400" />
          <span>{t('nav.logout')}</span>
        </button>
      </div>
    </aside>
  )
}
