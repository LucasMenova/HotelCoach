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
import {
  Home, ClipboardList, Wrench, Package, UtensilsCrossed,
  ShoppingCart, Users, Calendar, DollarSign,
  CheckSquare, Truck,
  LogOut, BarChart2, FolderOpen, CalendarClock,
  ChevronDown, Globe, Sun, Moon, Dumbbell, Shield, BedDouble,
  CalendarCheck, Tag, UserCircle, Clock, MessageCircle,
  ClipboardCheck, Receipt, History,
  ShieldCheck, Layers, Ticket,
  Users as UsersIcon, Building2, FileText,
  Box, WashingMachine, TrendingUp, Megaphone, Star, ClipboardCheck as ClipboardCheckIcon,
  Target,
} from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme, languageLabels, type Language } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { Logo } from './Logo'
import { CommandPalette, useCommandPaletteShortcut } from './CommandPalette'
import { Search } from 'lucide-react'

interface NavItem {
  label: string
  href: string
  icon: React.ReactNode
  badge?: number
}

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

export function useNavItems() {
  const { t } = useTheme()
  const ownerNav: NavItem[] = [
    { label: t('nav.home'), href: '/owner', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: t('nav.chat'), href: '/owner/chat', icon: <MessageCircle size={18} strokeWidth={1.5} /> },
    { label: t('nav.approvals'), href: '/owner/approvals', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: t('nav.financial'), href: '/owner/financial', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: t('nav.digest'), href: '/owner/digest', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: t('nav.schedule'), href: '/owner/schedule', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: t('nav.audit'), href: '/admin/audit', icon: <Shield size={18} strokeWidth={1.5} /> },
  ]
  const managerNav: NavItem[] = [
    { label: t('nav.dashboard'), href: '/manager', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: t('nav.chat'), href: '/manager/chat', icon: <MessageCircle size={18} strokeWidth={1.5} /> },
    { label: t('nav.today'), href: '/manager/today', icon: <Clock size={18} strokeWidth={1.5} /> },
    { label: t('nav.reservations'), href: '/manager/reservations', icon: <CalendarCheck size={18} strokeWidth={1.5} /> },
    { label: 'Lista de espera', href: '/manager/waitlist', icon: <Clock size={18} strokeWidth={1.5} /> },
    { label: 'Rooming list', href: '/manager/rooming-list', icon: <BedDouble size={18} strokeWidth={1.5} /> },
    { label: 'Pré-check-ins', href: '/manager/pre-checkins', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: 'Mapa anual', href: '/manager/yearly-map', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: 'Grupos', href: '/manager/groups', icon: <UsersIcon size={18} strokeWidth={1.5} /> },
    { label: 'Corporate', href: '/manager/corporate', icon: <Building2 size={18} strokeWidth={1.5} /> },
    { label: 'Templates', href: '/manager/settings/templates', icon: <FolderOpen size={18} strokeWidth={1.5} /> },
    { label: 'Contratos', href: '/manager/settings/contracts', icon: <FileText size={18} strokeWidth={1.5} /> },
    { label: 'Políticas cancelamento', href: '/manager/settings/cancellation-policies', icon: <ShieldCheck size={18} strokeWidth={1.5} /> },
    { label: 'Pacotes', href: '/manager/settings/packages', icon: <Layers size={18} strokeWidth={1.5} /> },
    { label: 'Códigos promo', href: '/manager/settings/promo-codes', icon: <Ticket size={18} strokeWidth={1.5} /> },
    { label: t('nav.rooms'), href: '/manager/rooms', icon: <BedDouble size={18} strokeWidth={1.5} /> },
    { label: t('nav.rates'), href: '/manager/rates', icon: <Tag size={18} strokeWidth={1.5} /> },
    { label: 'Tarifas dinâmicas', href: '/manager/yield', icon: <TrendingUp size={18} strokeWidth={1.5} /> },
    { label: t('nav.channels'), href: '/manager/channels', icon: <Globe size={18} strokeWidth={1.5} /> },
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
    { label: t('nav.wellness'), href: '/manager/wellness', icon: <Dumbbell size={18} strokeWidth={1.5} /> },
    { label: t('nav.housekeeping'), href: '/manager/housekeeping', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: 'Lavanderia', href: '/manager/laundry', icon: <WashingMachine size={18} strokeWidth={1.5} /> },
    { label: 'Lost & Found', href: '/manager/lost-found', icon: <Box size={18} strokeWidth={1.5} /> },
    { label: 'Night Audit', href: '/manager/night-audit', icon: <ClipboardCheck size={18} strokeWidth={1.5} /> },
    { label: t('nav.cashClose'), href: '/manager/cash-close', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: 'Cobrança', href: '/manager/billing', icon: <Receipt size={18} strokeWidth={1.5} /> },
    { label: t('nav.financial'), href: '/manager/financial', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: t('nav.schedule'), href: '/manager/schedule', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: t('nav.reports'), href: '/manager/reports', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: 'Analíticos', href: '/manager/reports/analytics', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: 'Forecast & Budget', href: '/manager/forecast', icon: <Target size={18} strokeWidth={1.5} /> },
    { label: 'Auditoria', href: '/manager/audit', icon: <History size={18} strokeWidth={1.5} /> },
    { label: 'Reviews / NPS', href: '/manager/reviews', icon: <Star size={18} strokeWidth={1.5} /> },
    { label: 'Campanhas', href: '/manager/campaigns', icon: <Megaphone size={18} strokeWidth={1.5} /> },
    { label: 'Políticas do hotel', href: '/manager/preferences', icon: <ShieldCheck size={18} strokeWidth={1.5} /> },
    { label: t('nav.documents'), href: '/manager/documents', icon: <FolderOpen size={18} strokeWidth={1.5} /> },
  ]
  const staffNav: NavItem[] = [
    { label: t('nav.home'), href: '/staff', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: t('nav.chat'), href: '/staff/chat', icon: <MessageCircle size={18} strokeWidth={1.5} /> },
    { label: t('staffDash.myTasks'), href: '/staff/tasks', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: t('staffDash.tickets'), href: '/staff/tickets', icon: <Wrench size={18} strokeWidth={1.5} /> },
  ]
  return { ownerNav, managerNav, staffNav }
}

export default function Sidebar() {
  const { currentUser, logout } = useAuth()
  const { t, theme, toggleTheme, language, setLanguage } = useTheme()
  const { ownerNav, managerNav, staffNav } = useNavItems()
  const [showLangPicker, setShowLangPicker] = useState(false)
  const { open: paletteOpen, setOpen: setPaletteOpen } = useCommandPaletteShortcut()
  const langShort: Record<Language, string> = { 'pt-BR': 'PT', en: 'EN', es: 'ES' }

  // Detecta Mac pra mostrar ⌘ vs Ctrl no atalho exibido
  const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform)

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

      {/* Search trigger — abre Command Palette */}
      <div className="px-3 pt-3 shrink-0">
        <button
          onClick={() => setPaletteOpen(true)}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-cc-md bg-bone-50 dark:bg-ink-500/40 border border-bone-200 dark:border-ink-400 text-ink-400 dark:text-bone-300 hover:border-sage-400 hover:text-ink-600 dark:hover:text-bone-50 transition-colors text-sm">
          <Search size={14} strokeWidth={1.5} className="flex-shrink-0" />
          <span className="flex-1 text-left text-xs">Buscar módulos…</span>
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-bone-100 dark:bg-ink-600 border border-bone-200 dark:border-ink-400 text-ink-500 dark:text-bone-400 hidden sm:inline-block">
            {isMac ? '⌘' : 'Ctrl'} K
          </kbd>
        </button>
      </div>

      {/* Nav (ocupa o meio inteiro) */}
      <nav className="flex-1 px-3 py-3 overflow-y-auto space-y-0.5">
        {navItems.map((item) => (
          <NavLink key={item.href} item={item} />
        ))}
      </nav>

      {/* Command Palette modal — fica fora do aside pra não overflow */}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />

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
