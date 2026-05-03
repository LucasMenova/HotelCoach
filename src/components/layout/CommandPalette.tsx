'use client'

/**
 * Command Palette — busca rápida de módulos com predição.
 *
 * Abre via:
 *   · Click no botão "Buscar (Ctrl+K)" no topo do Sidebar
 *   · Atalho de teclado Ctrl+K / Cmd+K (em qualquer lugar do app)
 *
 * UX:
 *   · Type → filtragem por substring + match parcial em palavras
 *   · ↑/↓ navega · Enter abre · Esc fecha
 *   · Lista vem direta de useNavItems() — single source of truth
 *   · Highlight do match dentro do label
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Search, X, ChevronRight, Command } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useNavItems } from './Sidebar'
import { cn } from '@/lib/utils'

type Item = {
  label: string
  href: string
  icon: React.ReactNode
  group: string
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
  if (l.includes(' ' + q)) return 300  // começo de palavra
  if (l.includes(q)) return 100
  // Match por iniciais: "tar dna" → "Tarifas dinâmicas"
  const words = l.split(' ')
  const qWords = q.split(' ')
  if (qWords.every(qw => words.some(w => w.startsWith(qw)))) return 50
  return 0
}

function highlightMatch(label: string, query: string): React.ReactNode {
  if (!query) return label
  const ll = normalize(label)
  const lq = normalize(query)
  const idx = ll.indexOf(lq)
  if (idx === -1) return label
  // Como `normalize` deformou (acento removido), mapeamos pos no label original
  // Fallback simples: encontra a substring case-insensitive no label original
  const re = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'i')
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

export function CommandPalette({
  open, onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const router = useRouter()
  const { currentUser } = useAuth()
  const { ownerNav, managerNav, staffNav } = useNavItems()
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // Compila lista única de items por role
  const allItems: Item[] = useMemo(() => {
    if (!currentUser) return []
    const role = (currentUser as { role?: string })?.role ?? 'manager'
    const items: Item[] = []
    if (role === 'owner') {
      ownerNav.forEach(i => items.push({ ...i, group: 'Owner' }))
      managerNav.forEach(i => items.push({ ...i, group: 'Gerência' }))
      staffNav.forEach(i => items.push({ ...i, group: 'Staff' }))
    } else if (role === 'manager') {
      managerNav.forEach(i => items.push({ ...i, group: 'Gerência' }))
    } else {
      staffNav.forEach(i => items.push({ ...i, group: 'Staff' }))
    }
    // Dedup por href (caso alguns apareçam em mais de um nav)
    const seen = new Set<string>()
    return items.filter(i => {
      if (seen.has(i.href)) return false
      seen.add(i.href)
      return true
    })
  }, [currentUser, ownerNav, managerNav, staffNav])

  const filtered = useMemo(() => {
    if (!query.trim()) return allItems.slice(0, 50)
    return allItems
      .map(item => ({ item, score: matchScore(item.label, query) }))
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 30)
      .map(x => x.item)
  }, [allItems, query])

  // Reset quando abre
  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIdx(0)
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }, [open])

  // Reset active idx quando filtra
  useEffect(() => { setActiveIdx(0) }, [query])

  // Scroll item ativo na view
  useEffect(() => {
    if (!listRef.current) return
    const active = listRef.current.querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`)
    active?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx])

  // ESC, ↑, ↓, Enter
  const handleKey = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault(); onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx(i => Math.min(filtered.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx(i => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const item = filtered[activeIdx]
      if (item) {
        router.push(item.href)
        onClose()
      }
    }
  }, [filtered, activeIdx, onClose, router])

  if (!open) return null

  // Agrupa por group
  const grouped = filtered.reduce<Record<string, Item[]>>((acc, item) => {
    (acc[item.group] = acc[item.group] || []).push(item)
    return acc
  }, {})

  let runningIdx = -1

  return (
    <div
      className="fixed inset-0 z-[100] bg-ink-700/40 backdrop-blur-sm flex items-start justify-center p-4 pt-[10vh]"
      onClick={onClose}>
      <div
        className="card-luxury w-full max-w-xl overflow-hidden shadow-2xl"
        onClick={e => e.stopPropagation()}
        onKeyDown={handleKey}>
        {/* Search input */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-bone-100">
          <Search size={18} strokeWidth={1.5} className="text-ink-400 flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            placeholder="Buscar módulos, telas, configurações…"
            value={query}
            onChange={e => setQuery(e.target.value)}
            className="flex-1 bg-transparent text-sm text-ink-700 placeholder:text-ink-400 outline-none"
          />
          <kbd className="text-[10px] font-mono text-ink-400 px-1.5 py-0.5 rounded bg-bone-100 border border-bone-200 hidden sm:inline-block">
            ESC
          </kbd>
          <button onClick={onClose} className="p-1 hover:bg-bone-100 rounded sm:hidden">
            <X size={16} strokeWidth={1.5} className="text-ink-500" />
          </button>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-[60vh] overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <Search size={20} strokeWidth={1.5} className="text-ink-300 mx-auto mb-2" />
              <p className="text-sm text-ink-500">Nenhum módulo encontrado pra "{query}"</p>
              <p className="text-[11px] text-ink-400 mt-1">Tente outra palavra ou só parte do nome</p>
            </div>
          ) : (
            Object.entries(grouped).map(([group, items]) => (
              <div key={group}>
                <div className="px-4 pt-3 pb-1 text-[10px] uppercase tracking-wider text-ink-400">
                  {group}
                </div>
                {items.map(item => {
                  runningIdx++
                  const idx = runningIdx
                  const isActive = idx === activeIdx
                  return (
                    <button
                      key={item.href}
                      data-idx={idx}
                      onClick={() => { router.push(item.href); onClose() }}
                      onMouseEnter={() => setActiveIdx(idx)}
                      className={cn(
                        'w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors',
                        isActive ? 'bg-bone-100' : 'hover:bg-bone-50'
                      )}>
                      <span className={cn('flex-shrink-0', isActive ? 'text-sage-600' : 'text-ink-400')}>
                        {item.icon}
                      </span>
                      <span className="flex-1 text-sm text-ink-700 truncate">
                        {highlightMatch(item.label, query)}
                      </span>
                      <span className={cn(
                        'text-[10px] font-mono text-ink-400 truncate hidden md:inline-block',
                        isActive && 'text-ink-500'
                      )}>
                        {item.href}
                      </span>
                      {isActive && (
                        <ChevronRight size={14} strokeWidth={1.5} className="text-ink-400 flex-shrink-0" />
                      )}
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer hints */}
        <div className="px-4 py-2 border-t border-bone-100 flex items-center justify-between text-[10px] text-ink-400">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="font-mono px-1 py-0.5 rounded bg-bone-100 border border-bone-200">↑↓</kbd>
              navegar
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="font-mono px-1 py-0.5 rounded bg-bone-100 border border-bone-200">↵</kbd>
              abrir
            </span>
          </div>
          <span>{filtered.length} resultado{filtered.length === 1 ? '' : 's'}</span>
        </div>
      </div>
    </div>
  )
}

/**
 * Hook que registra o atalho global Ctrl+K / Cmd+K.
 * Uso: const { open, setOpen } = useCommandPaletteShortcut()
 */
export function useCommandPaletteShortcut() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(o => !o)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  return { open, setOpen }
}
