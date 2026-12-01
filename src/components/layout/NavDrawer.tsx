'use client'

/**
 * NavDrawer — menu completo no celular (Header ☰ e botão "Mais" do dock).
 *
 * · Fonte única: useNavItems().groupsFor(role) — sem lista própria.
 * · Busca sem acento por nome e sinônimos; Enter abre o primeiro resultado.
 * · Grupos recolhíveis (estado salvo por aparelho); o grupo da tela atual
 *   abre sozinho.
 * · Portal no <body> (o topbar/dock em vidro viraria containing block de
 *   `fixed`), Esc e clique fora fecham, foco volta ao gatilho, scroll do
 *   body travado enquanto aberto.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ChevronDown, LogOut, Moon, Search, Settings, ShieldCheck, Sun, X } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { Logo } from './Logo'
import { isNavActive, normalizeNav, useNavItems, type NavItem } from './useNavItems'

const STORAGE_KEY = 'mh.nav.collapsed'

function readCollapsed(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}

function writeCollapsed(v: Record<string, boolean>) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(v))
  } catch {
    /* modo privado: só não lembra */
  }
}

function score(item: NavItem, q: string): number {
  const l = normalizeNav(item.label)
  const k = normalizeNav(item.keywords ?? '')
  if (l === q) return 1000
  if (l.startsWith(q)) return 500
  if (l.includes(` ${q}`)) return 300
  if (l.includes(q)) return 200
  if (k.split(' ').some((w) => w.startsWith(q))) return 120
  const words = `${l} ${k}`.split(' ')
  if (q.split(' ').every((qw) => words.some((w) => w.startsWith(qw)))) return 60
  return 0
}

export function NavDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname()
  const router = useRouter()
  const { currentUser, logout } = useAuth()
  const { t, tt, theme, toggleTheme } = useTheme()
  const { groupsFor } = useNavItems()
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [mounted, setMounted] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    setMounted(true)
    setCollapsed(readCollapsed())
  }, [])

  const groups = useMemo(() => groupsFor(currentUser?.role), [groupsFor, currentUser?.role])

  // Item ativo = prefixo mais longo (evita marcar "Relatórios" e "DRE" juntos).
  const activeHref = useMemo(() => {
    let best: string | null = null
    for (const g of groups) for (const it of g.items) if (isNavActive(pathname, it.href) && (!best || it.href.length > best.length)) best = it.href
    return best
  }, [groups, pathname])

  const results = useMemo(() => {
    const q = normalizeNav(query)
    if (!q) return null
    const seen = new Set<string>()
    return groups
      .flatMap((g) => g.items.map((item) => ({ item, group: g.label, s: score(item, q) })))
      .filter((x) => x.s > 0 && !seen.has(x.item.href) && seen.add(x.item.href))
      .sort((a, b) => b.s - a.s)
      .slice(0, 20)
  }, [groups, query])

  useEffect(() => {
    if (!open) return
    returnFocus.current = document.activeElement as HTMLElement | null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    requestAnimationFrame(() => closeRef.current?.focus())
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current()
      }
      if (e.key === 'Tab' && panelRef.current) {
        const nodes = panelRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input')
        if (!nodes.length) return
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      returnFocus.current?.focus?.()
    }
  }, [open])

  useEffect(() => {
    if (!open) setQuery('')
  }, [open])

  if (!mounted || !open || !currentUser) return null

  const toggleGroup = (id: string, isOpen: boolean) => {
    const next = { ...collapsed, [id]: isOpen }
    setCollapsed(next)
    writeCollapsed(next)
  }

  const roleLabel = t(`role.${currentUser.role}`)

  const linkCls = (active: boolean) =>
    cn(
      'flex items-center gap-3 rounded-full px-3 py-2.5 text-sm font-medium transition-colors duration-mh-fast ease-mh',
      active ? 'mh-nav-pill text-ink-700 dark:text-bone-50' : 'text-ink-400 hover:bg-white/40 hover:text-ink-700 dark:text-bone-300 dark:hover:bg-white/5 dark:hover:text-bone-50',
    )

  return createPortal(
    <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="absolute inset-0 bg-ink-900/55" onClick={onClose} aria-hidden />
      <aside ref={panelRef} className="mh-dock absolute bottom-2 left-2 top-2 flex w-[min(20rem,calc(100vw-1rem))] flex-col overflow-hidden animate-slide-in-left">
        <div className="flex items-center justify-between border-b border-cc-border px-4 pb-3 pt-4">
          <Logo size="sm" subtitle={roleLabel || t('app.name')} />
          <h2 id={titleId} className="sr-only">
            {tt('nav.menu', 'Menu')}
          </h2>
          <button ref={closeRef} type="button" onClick={onClose} aria-label={tt('common.close', 'Fechar')} className="rounded-full p-2 text-ink-400 hover:bg-white/40 hover:text-ink-700 dark:hover:bg-white/5">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <div className="px-3 pb-2 pt-3">
          <label className="relative block">
            <span className="sr-only">{tt('nav.searchModules', 'Buscar módulo')}</span>
            <Search size={15} strokeWidth={1.5} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && results?.[0]) {
                  e.preventDefault()
                  router.push(results[0].item.href)
                  onClose()
                }
              }}
              placeholder={tt('nav.searchModules', 'Buscar módulo')}
              enterKeyHint="go"
              className="input !rounded-full !py-2.5 !pl-10 text-base sm:text-sm"
            />
          </label>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-3" aria-label={tt('nav.menu', 'Menu')}>
          {results ? (
            results.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-ink-400">{tt('nav.noResults', 'Nenhum módulo com esse nome.')}</p>
            ) : (
              <ul className="space-y-0.5 pt-1">
                {results.map(({ item, group }) => (
                  <li key={item.href}>
                    <Link href={item.href} onClick={onClose} className={linkCls(item.href === activeHref)}>
                      <span className={item.href === activeHref ? 'text-sage-500' : 'text-ink-300'}>{item.icon}</span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      <span className="mono-label !text-[9px]">{group}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )
          ) : (
            groups.map((g, gi) => {
              const hasActive = g.items.some((i) => i.href === activeHref)
              const stored = collapsed[g.id]
              const isOpen = stored === undefined ? hasActive || gi === 0 : stored || hasActive
              return (
                <div key={g.id} className="pt-2">
                  <button
                    type="button"
                    onClick={() => toggleGroup(g.id, !isOpen)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center justify-between rounded-full px-3 py-1.5 text-left"
                  >
                    <span className="kicker">{g.label}</span>
                    <span className="flex items-center gap-1.5 text-ink-300">
                      <span className="mono-label !text-[9px]">{g.items.length}</span>
                      <ChevronDown size={14} strokeWidth={1.5} className={cn('transition-transform duration-mh-fast', isOpen && 'rotate-180')} />
                    </span>
                  </button>
                  {isOpen && (
                    <ul className="mt-0.5 space-y-0.5">
                      {g.items.map((item) => {
                        const active = item.href === activeHref
                        return (
                          <li key={item.href}>
                            <Link href={item.href} onClick={onClose} aria-current={active ? 'page' : undefined} className={linkCls(active)}>
                              <span className={active ? 'text-sage-500' : 'text-ink-300'}>{item.icon}</span>
                              <span className="min-w-0 flex-1 truncate">{item.label}</span>
                              {active && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-clay-400" />}
                            </Link>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              )
            })
          )}
        </nav>

        <div className="space-y-0.5 border-t border-cc-border px-3 py-3">
          <Link href="/settings" onClick={onClose} className={linkCls(pathname === '/settings' || pathname === '/settings/profile')}>
            <Settings size={18} strokeWidth={1.5} className="text-ink-300" />
            <span className="flex-1 truncate">{t('nav.settings')}</span>
            <span className="truncate text-[11px] font-normal text-ink-300">{currentUser.name.split(' ')[0]}</span>
          </Link>
          <Link href="/settings/security" onClick={onClose} className={linkCls(!!pathname?.startsWith('/settings/security'))}>
            <ShieldCheck size={18} strokeWidth={1.5} className="text-ink-300" />
            <span>{tt('security.title', 'Segurança')}</span>
          </Link>
          <div className="flex items-center gap-1">
            <button type="button" onClick={toggleTheme} className={cn(linkCls(false), 'flex-1')}>
              {theme === 'dark' ? <Sun size={18} strokeWidth={1.5} className="text-ink-300" /> : <Moon size={18} strokeWidth={1.5} className="text-ink-300" />}
              <span>{theme === 'dark' ? tt('nav.lightMode', 'Modo claro') : tt('nav.darkMode', 'Modo escuro')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose()
                void logout()
              }}
              className={cn(linkCls(false), 'flex-1')}
            >
              <LogOut size={18} strokeWidth={1.5} className="text-ink-300" />
              <span>{t('nav.logout')}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>,
    document.body,
  )
}
