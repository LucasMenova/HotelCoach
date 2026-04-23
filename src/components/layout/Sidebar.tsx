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
  ShoppingCart, Users, Building, Calendar, DollarSign,
  Settings, CheckSquare, Truck, Heart,
  LogOut, Bell, BarChart2, Star, BookOpen, FolderOpen, CalendarClock,
  MapPin, ChevronDown, Globe, Sun, Moon, Dumbbell, Plus, X, Shield, BedDouble,
  CalendarCheck, Tag, UserCircle, Clock
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme, languageLabels, type Language } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import type { Property } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Logo } from './Logo'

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

function useNavItems() {
  const { t } = useTheme()
  const ownerNav: NavItem[] = [
    { label: t('nav.home'), href: '/owner', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: t('nav.approvals'), href: '/owner/approvals', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: t('nav.financial'), href: '/owner/financial', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: t('nav.digest'), href: '/owner/digest', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: t('nav.schedule'), href: '/owner/schedule', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: t('nav.audit'), href: '/admin/audit', icon: <Shield size={18} strokeWidth={1.5} /> },
  ]
  const managerNav: NavItem[] = [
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
    { label: t('nav.wellness'), href: '/manager/wellness', icon: <Dumbbell size={18} strokeWidth={1.5} /> },
    { label: t('nav.cashClose'), href: '/manager/cash-close', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: t('nav.financial'), href: '/manager/financial', icon: <DollarSign size={18} strokeWidth={1.5} /> },
    { label: t('nav.schedule'), href: '/manager/schedule', icon: <Calendar size={18} strokeWidth={1.5} /> },
    { label: t('nav.reports'), href: '/manager/reports', icon: <BarChart2 size={18} strokeWidth={1.5} /> },
    { label: t('nav.documents'), href: '/manager/documents', icon: <FolderOpen size={18} strokeWidth={1.5} /> },
  ]
  const staffNav: NavItem[] = [
    { label: t('nav.home'), href: '/staff', icon: <Home size={18} strokeWidth={1.5} /> },
    { label: t('staffDash.myTasks'), href: '/staff/tasks', icon: <CheckSquare size={18} strokeWidth={1.5} /> },
    { label: t('staffDash.tickets'), href: '/staff/tickets', icon: <Wrench size={18} strokeWidth={1.5} /> },
  ]
  return { ownerNav, managerNav, staffNav }
}

export default function Sidebar() {
  const { currentUser, logout } = useAuth()
  const { t, theme, toggleTheme, language, setLanguage } = useTheme()
  const { currentProperty, allProperties, switchProperty, addProperty } = useProperty()
  const { ownerNav, managerNav, staffNav } = useNavItems()
  const [showPropertyPicker, setShowPropertyPicker] = useState(false)
  const [showLangPicker, setShowLangPicker] = useState(false)
  const [showNewProperty, setShowNewProperty] = useState(false)
  const [newPropForm, setNewPropForm] = useState<{ name: string; location: string; type: string }>({
    name: '',
    location: '',
    type: 'vacation',
  })
  const langShort: Record<Language, string> = { 'pt-BR': 'PT', en: 'EN', es: 'ES' }

  if (!currentUser) return null

  const navItems =
    currentUser.role === 'owner' ? ownerNav : currentUser.role === 'manager' ? managerNav : staffNav

  const roleLabel = t(`role.${currentUser.role}`)

  return (
    <aside className="hidden md:flex flex-col w-64 h-screen bg-sage-50 dark:bg-ink-600 border-r border-cc-border dark:border-ink-500 fixed left-0 top-0 z-30">
      {/* Brand lockup — vertically aligned to page Header (h-14) */}
      <div className="h-14 flex items-center px-5 border-b border-cc-border dark:border-ink-500 shrink-0">
        <Logo size="md" subtitle={roleLabel} />
      </div>

      {/* Property Switcher */}
      <div className="px-3 pt-3 pb-3 border-b border-cc-border dark:border-ink-500">
        <button
          onClick={() => setShowPropertyPicker(!showPropertyPicker)}
          className="w-full flex items-center gap-3 hover:bg-bone-100 dark:hover:bg-ink-500/50 rounded-cc-md px-2.5 py-2 transition duration-cc-fast ease-cc-out"
        >
          <img
            src={currentProperty.photoUrl}
            alt={currentProperty.name}
            className="w-9 h-9 rounded-cc-sm object-cover flex-shrink-0"
          />
          <div className="flex-1 min-w-0 text-left">
            <p className="text-ink-600 dark:text-bone-50 text-sm font-medium truncate">{currentProperty.name}</p>
            <p className="text-ink-300 dark:text-bone-300 text-[10.5px] font-mono flex items-center gap-1 truncate mt-0.5">
              <MapPin size={9} strokeWidth={1.5} />
              {currentProperty.location}
            </p>
          </div>
          <ChevronDown
            size={14}
            strokeWidth={1.5}
            className={cn(
              'text-ink-300 dark:text-bone-300 transition duration-cc-fast',
              showPropertyPicker && 'rotate-180',
            )}
          />
        </button>

        {showPropertyPicker && (
          <div className="mt-2 space-y-1">
            {allProperties.map((prop) => (
              <button
                key={prop.id}
                onClick={() => {
                  switchProperty(prop.id)
                  setShowPropertyPicker(false)
                }}
                className={cn(
                  'w-full flex items-center gap-2.5 px-2 py-2 rounded-cc-md text-left transition duration-cc-fast',
                  prop.id === currentProperty.id
                    ? 'bg-sage-50 dark:bg-sage-500/20 text-sage-600 dark:text-sage-200'
                    : 'text-ink-400 dark:text-bone-300 hover:bg-bone-100 dark:hover:bg-ink-500/50 hover:text-ink-600 dark:hover:text-bone-50',
                )}
              >
                <img
                  src={prop.photoUrl}
                  alt={prop.name}
                  className="w-7 h-7 rounded-cc-sm object-cover flex-shrink-0"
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

            {!showNewProperty ? (
              <button
                onClick={() => setShowNewProperty(true)}
                className="w-full flex items-center gap-2 px-2 py-2 rounded-cc-md text-ink-400 dark:text-bone-300 hover:text-ink-600 dark:hover:text-bone-50 hover:bg-bone-100 dark:hover:bg-ink-500/50 transition duration-cc-fast mt-1"
              >
                <Plus size={14} strokeWidth={1.5} />
                <span className="text-xs">Nova propriedade</span>
              </button>
            ) : (
              <div className="mt-2 p-3 bg-white border border-cc-border rounded-cc-md space-y-2">
                <div className="flex items-center justify-between">
                  <span className="cc-kicker">Nova propriedade</span>
                  <button
                    onClick={() => setShowNewProperty(false)}
                    className="text-ink-300 dark:text-bone-400 hover:text-ink-600 dark:hover:text-bone-50"
                  >
                    <X size={12} strokeWidth={1.5} />
                  </button>
                </div>
                <input
                  type="text"
                  placeholder="Nome"
                  value={newPropForm.name}
                  onChange={(e) => setNewPropForm((p) => ({ ...p, name: e.target.value }))}
                  className="cc-input !py-1.5 !text-xs"
                  autoFocus
                />
                <input
                  type="text"
                  placeholder="Cidade, Estado"
                  value={newPropForm.location}
                  onChange={(e) => setNewPropForm((p) => ({ ...p, location: e.target.value }))}
                  className="cc-input !py-1.5 !text-xs"
                />
                <select
                  value={newPropForm.type}
                  onChange={(e) => setNewPropForm((p) => ({ ...p, type: e.target.value }))}
                  className="cc-input !py-1.5 !text-xs"
                >
                  <option value="primary">Hotel principal</option>
                  <option value="vacation">Resort / sazonal</option>
                  <option value="ranch">Pousada rural</option>
                  <option value="apartment">Aparthotel</option>
                </select>
                <button
                  onClick={() => {
                    if (!newPropForm.name.trim() || !newPropForm.location.trim()) return
                    addProperty({
                      id: `prop-${Date.now()}`,
                      name: newPropForm.name.trim(),
                      location: newPropForm.location.trim(),
                      type: newPropForm.type as Property['type'],
                      photoUrl:
                        'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?w=400',
                      bedrooms: 0,
                      bathrooms: 0,
                      sqMeters: 0,
                      status: 'active',
                    })
                    toast.success(`${newPropForm.name} adicionada`)
                    setNewPropForm({ name: '', location: '', type: 'vacation' })
                    setShowNewProperty(false)
                    setShowPropertyPicker(false)
                  }}
                  disabled={!newPropForm.name.trim() || !newPropForm.location.trim()}
                  className="cc-btn-primary w-full !py-1.5 !text-xs disabled:opacity-40"
                >
                  Adicionar
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* User */}
      <Link
        href="/settings"
        className="block px-4 py-4 border-b border-cc-border dark:border-ink-500 hover:bg-bone-100 dark:hover:bg-ink-500/50 transition duration-cc-fast"
      >
        <div className="flex items-center gap-3">
          {currentUser.avatar ? (
            <img
              src={currentUser.avatar}
              alt={currentUser.name}
              className="w-9 h-9 rounded-full object-cover ring-2 ring-sage-200"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-sage-500 flex items-center justify-center text-white text-sm font-medium">
              {currentUser.name.charAt(0)}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <p className="text-ink-600 dark:text-bone-50 text-sm font-medium truncate">
              {currentUser.name.split(' ')[0]}
            </p>
            <p className="text-ink-300 dark:text-bone-300 text-xs">{roleLabel}</p>
          </div>
        </div>
      </Link>

      {/* Nav */}
      <nav className="flex-1 px-3 py-4 overflow-y-auto space-y-0.5">
        {navItems.map((item) => (
          <NavLink key={item.href} item={item} />
        ))}
      </nav>

      {/* Footer */}
      <div className="px-3 py-4 border-t border-cc-border dark:border-ink-500 space-y-0.5">
        <div className="relative flex items-center gap-2 mb-2 px-1">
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

        <NavLink
          item={{
            label: t('nav.settings'),
            href: '/settings',
            icon: <Settings size={18} strokeWidth={1.5} />,
          }}
        />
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
