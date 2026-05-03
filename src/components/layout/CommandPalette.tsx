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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Search, X } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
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
          ? <mark key={i} className="bg-clay-200 text-clay-900 rounded px-0.5">{p}</mark>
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

  return (
    <div ref={containerRef} className="relative">
      {/* Input */}
      <div className={cn(
        'flex items-center gap-2 px-3 py-2 rounded-cc-md border transition-colors',
        showDropdown
          ? 'bg-bone-50 dark:bg-ink-500/40 border-sage-400 dark:border-sage-500'
          : 'bg-bone-50 dark:bg-ink-500/40 border-bone-200 dark:border-ink-400 hover:border-ink-300 dark:hover:border-ink-300'
      )}>
        <Search size={14} strokeWidth={1.5} className="flex-shrink-0 text-ink-400 dark:text-bone-400" />
        <input
          ref={inputRef}
          type="text"
          placeholder="Buscar módulos…"
          value={query}
          onChange={e => { setQuery(e.target.value); setOpen(true) }}
          onFocus={() => { if (query.trim()) setOpen(true) }}
          onKeyDown={handleKey}
          className="flex-1 bg-transparent text-xs text-ink-700 dark:text-bone-50 placeholder:text-ink-400 dark:placeholder:text-bone-400 outline-none min-w-0"
        />
        {query ? (
          <button
            onClick={() => { setQuery(''); inputRef.current?.focus() }}
            className="p-0.5 hover:bg-bone-200 dark:hover:bg-ink-400 rounded text-ink-400 flex-shrink-0">
            <X size={12} strokeWidth={1.5} />
          </button>
        ) : (
          <kbd className="text-[9px] font-mono px-1 py-0.5 rounded bg-bone-100 dark:bg-ink-600 border border-bone-200 dark:border-ink-400 text-ink-500 dark:text-bone-400 hidden md:inline-block flex-shrink-0">
            {isMac ? '⌘K' : 'Ctrl K'}
          </kbd>
        )}
      </div>

      {/* Dropdown */}
      {showDropdown && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 card-luxury overflow-hidden shadow-xl">
          {filtered.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-ink-400">
              Nenhum módulo encontrado
            </div>
          ) : (
            <>
              {filtered.map((item, idx) => {
                const isActive = idx === activeIdx
                return (
                  <button
                    key={item.href}
                    onClick={() => {
                      router.push(item.href)
                      setQuery('')
                      setOpen(false)
                      inputRef.current?.blur()
                    }}
                    onMouseEnter={() => setActiveIdx(idx)}
                    className={cn(
                      'w-full flex items-center gap-2 px-3 py-2 text-left transition-colors',
                      isActive ? 'bg-sage-50 dark:bg-sage-500/20' : 'hover:bg-bone-50 dark:hover:bg-ink-500/40'
                    )}>
                    <span className={cn('flex-shrink-0', isActive ? 'text-sage-600 dark:text-sage-300' : 'text-ink-400 dark:text-bone-400')}>
                      {item.icon}
                    </span>
                    <span className="flex-1 text-xs text-ink-700 dark:text-bone-50 truncate">
                      {highlightMatch(item.label, query)}
                    </span>
                  </button>
                )
              })}
              <div className="px-3 py-1.5 border-t border-bone-100 dark:border-ink-500 text-[10px] text-ink-400 flex items-center justify-between">
                <span className="inline-flex items-center gap-2">
                  <span><kbd className="font-mono">↑↓</kbd> nav</span>
                  <span><kbd className="font-mono">↵</kbd> abrir</span>
                </span>
                <span>{filtered.length} de {allItems.length}</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
