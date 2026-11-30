'use client'

/**
 * SidebarSearch — busca rápida de módulos como dropdown inline.
 *
 * UX (Lucas pediu — modal era overhead):
 *   · Input direto no sidebar
 *   · Type → dropdown aparece abaixo já filtrado (sem clique extra)
 *   · ↑/↓ navega · Enter abre · Esc limpa+blur · Ctrl+K foca
 *   · Click fora fecha
 *
 * Filtragem por matchScore com 5 níveis:
 *   exact (1000) > prefix (500) > word start (300) > substring (100) > iniciais (50)
 * Acentos normalizados ("pre check" bate "Pré-check-ins").
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { CornerDownLeft, Search, X } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useFx } from '@/components/fx/FxProvider'
import { useNavItems } from './useNavItems'
import { cn } from '@/lib/utils'

type Item = {
  label: string
  href: string
  icon: React.ReactNode
}

function normalize(s: string): string {
  return s.toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')  // remove acentos
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function matchScore(label: string, query: string): number {
  if (!query) return 1
  const l = normalize(label)
  const q = normalize(query)
  if (l === q) return 1000
  if (l.startsWith(q)) return 500
  if (l.includes(' ' + q)) return 300
  if (l.includes(q)) return 100
  const words = l.split(' ')
  const qWords = q.split(' ')
  if (qWords.every(qw => words.some(w => w.startsWith(qw)))) return 50
  return 0
}

function highlightMatch(label: string, query: string): React.ReactNode {
  if (!query.trim()) return label
  const re = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'i')
  if (!re.test(label)) {
    // Fallback: testa sem acentos
    const ll = normalize(label)
    const lq = normalize(query)
    if (!ll.includes(lq)) return label
    return label
  }
  const parts = label.split(re)
  return (
    <>
      {parts.map((p, i) =>
        re.test(p)
          ? <mark key={i} className="bg-clay-100 text-clay-600 rounded-[4px] px-0.5">{p}</mark>
          : <span key={i}>{p}</span>
      )}
    </>
  )
}

export function SidebarSearch() {
  const router = useRouter()
  const { currentUser } = useAuth()
  const { ownerNav, managerNav, staffNav } = useNavItems()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const { mode } = useFx()
  const reduce = useReducedMotion()
  const rich = mode === 'full' && !reduce

  const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform)

  // Items por role (single source via useNavItems)
  const allItems: Item[] = useMemo(() => {
    if (!currentUser) return []
    const role = (currentUser as { role?: string })?.role ?? 'manager'
    const items: Item[] = []
    if (role === 'owner') {
      ownerNav.forEach(i => items.push(i))
      managerNav.forEach(i => items.push(i))
      staffNav.forEach(i => items.push(i))
    } else if (role === 'manager') {
      managerNav.forEach(i => items.push(i))
    } else {
      staffNav.forEach(i => items.push(i))
    }
    const seen = new Set<string>()
    return items.filter(i => {
      if (seen.has(i.href)) return false
      seen.add(i.href)
      return true
    })
  }, [currentUser, ownerNav, managerNav, staffNav])

  const filtered = useMemo(() => {
    if (!query.trim()) return [] // dropdown só abre quando digita
    return allItems
      .map(item => ({ item, score: matchScore(item.label, query) }))
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)  // dropdown compacto, top 8
      .map(x => x.item)
  }, [allItems, query])

  // Reset active idx quando filtra
  useEffect(() => { setActiveIdx(0) }, [query])

  // Click fora fecha
  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', handler)
    return () => window.removeEventListener('mousedown', handler)
  }, [open])

  // Atalho global Ctrl+K / Cmd+K foca o input
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const handleKey = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      setQuery('')
      setOpen(false)
      inputRef.current?.blur()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (filtered.length > 0) {
        setOpen(true)
        setActiveIdx(i => Math.min(filtered.length - 1, i + 1))
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx(i => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const item = filtered[activeIdx]
      if (item) {
        router.push(item.href)
        setQuery('')
        setOpen(false)
        inputRef.current?.blur()
      }
    }
  }, [filtered, activeIdx, router])

  const showDropdown = open && query.trim().length > 0
  const optionId = (idx: number) => `${listId}-opt-${idx}`

  return (
    <div ref={containerRef} className="relative">
      {/* Input — pílula de vidro */}
      <div className={cn(
        'flex items-center gap-2 pl-3 pr-2 py-2 rounded-full border transition-[border-color,background-color,box-shadow] duration-mh-fast ease-mh',
        showDropdown
          ? 'bg-[color:var(--glass-bg-strong)] border-clay-400/50 shadow-[0_0_0_4px_var(--color-focus)]'
          : 'bg-white/35 dark:bg-white/[0.05] border-[color:var(--glass-border)] hover:bg-white/50 dark:hover:bg-white/[0.07] focus-within:border-clay-400/50 focus-within:shadow-[0_0_0_4px_var(--color-focus)]'
      )}>
        <Search size={14} strokeWidth={1.5} className="flex-shrink-0 text-ink-400" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Buscar módulos"
          aria-expanded={showDropdown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showDropdown && filtered[activeIdx] ? optionId(activeIdx) : undefined}
          placeholder="Buscar módulos…"
          value={query}
          onChange={e => { setQuery(e.target.value); setOpen(true) }}
          onFocus={() => { if (query.trim()) setOpen(true) }}
          onKeyDown={handleKey}
          className="flex-1 min-w-0 text-xs text-ink-700 placeholder:text-ink-400 !bg-transparent !border-0 !shadow-none !outline-none focus:!shadow-none"
        />
        {query ? (
          <button
            type="button"
            onClick={() => { setQuery(''); inputRef.current?.focus() }}
            aria-label="Limpar busca"
            className="w-5 h-5 flex items-center justify-center rounded-full text-ink-400 hover:text-ink-700 hover:bg-white/50 dark:hover:bg-white/[0.08] transition-colors flex-shrink-0">
            <X size={12} strokeWidth={1.5} />
          </button>
        ) : (
          <kbd className="text-[9.5px] font-mono px-1.5 py-0.5 rounded-full bg-white/50 dark:bg-white/[0.06] border border-[color:var(--glass-border)] text-ink-400 hidden md:inline-block flex-shrink-0">
            {isMac ? '⌘K' : 'Ctrl K'}
          </kbd>
        )}
      </div>

      {/* Dropdown — popover glass-strong */}
      <AnimatePresence>
        {showDropdown && (
          <motion.div
            key="search-popover"
            initial={rich ? { opacity: 0, y: -6, scale: 0.98 } : false}
            animate={{ opacity: 1, y: 0, scale: 1, transitionEnd: { transform: 'none' } }}
            exit={rich ? { opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.14 } } : undefined}
            transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
            style={{ transformOrigin: 'top center' }}
            className="absolute left-0 right-0 top-full mt-2 z-50 glass-strong rounded-[20px] overflow-hidden shadow-glass-lg"
          >
            {filtered.length === 0 ? (
              <div className="px-4 py-5 text-center">
                <p className="text-xs text-ink-700">Nenhum módulo encontrado.</p>
                <p className="mono-label !text-[10px] mt-1">tente outra palavra</p>
              </div>
            ) : (
              <>
                <div id={listId} role="listbox" aria-label="Módulos" className="p-1.5">
                  {filtered.map((item, idx) => {
                    const isActive = idx === activeIdx
                    return (
                      <button
                        key={item.href}
                        id={optionId(idx)}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        tabIndex={-1}
                        onClick={() => {
                          router.push(item.href)
                          setQuery('')
                          setOpen(false)
                          inputRef.current?.blur()
                        }}
                        onMouseEnter={() => setActiveIdx(idx)}
                        className="relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[14px] text-left"
                      >
                        {isActive && (
                          rich ? (
                            <motion.span
                              layoutId="sidebar-search-active"
                              aria-hidden
                              className="absolute inset-0 rounded-[14px] bg-sage-500/10 dark:bg-white/[0.07] border border-sage-500/15 dark:border-white/10"
                              transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                            />
                          ) : (
                            <span aria-hidden className="absolute inset-0 rounded-[14px] bg-sage-500/10 dark:bg-white/[0.07] border border-sage-500/15 dark:border-white/10" />
                          )
                        )}
                        <span className={cn('relative flex-shrink-0 transition-colors duration-mh-fast', isActive ? 'text-sage-600' : 'text-ink-400')}>
                          {item.icon}
                        </span>
                        <span className="relative flex-1 text-xs text-ink-700 truncate">
                          {highlightMatch(item.label, query)}
                        </span>
                        {isActive && (
                          <CornerDownLeft size={12} strokeWidth={1.5} className="relative flex-shrink-0 text-ink-400" aria-hidden />
                        )}
                      </button>
                    )
                  })}
                </div>
                <div className="px-3.5 py-2 border-t border-[color:var(--glass-border-soft)] flex items-center justify-between font-mono text-[10px] text-ink-400">
                  <span className="inline-flex items-center gap-2.5">
                    <span><kbd className="font-mono">↑↓</kbd> navegar</span>
                    <span><kbd className="font-mono">↵</kbd> abrir</span>
                  </span>
                  <span className="tabular-nums">{filtered.length} de {allItems.length}</span>
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
