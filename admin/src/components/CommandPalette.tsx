'use client'

// Command palette — Cmd+K ou clique na busca do topbar.
// Fase 1: navegação estática. Fase 2 soma entradas dinâmicas do browser
// de entidades (tabelas, pessoas, propriedades).
// Scrim petróleo desfocado + painel glass-strong.

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Command } from 'cmdk'
import { NAV } from '@/lib/nav'
import { ArrowRight, Search } from 'lucide-react'

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const router = useRouter()

  // Atalho global Cmd+K / Ctrl+K
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        onOpenChange(!open)
      }
      if (e.key === 'Escape') onOpenChange(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[14vh] px-4 bg-ink-900/55 animate-fade-in"
      onClick={() => onOpenChange(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl glass-strong liquid-edge !rounded-[24px] overflow-hidden animate-scale-in"
      >
        <Command label="Busca" className="w-full">
          <div className="flex items-center gap-3 px-5 border-b border-cc-border">
            <Search size={16} strokeWidth={1.5} className="text-ink-300 shrink-0" />
            <Command.Input
              placeholder="Buscar páginas, entidades, pessoas…"
              className="w-full bg-transparent py-4 text-[14.5px] text-ink-700 placeholder:text-ink-300 focus:outline-none"
              autoFocus
            />
          </div>

          <Command.List className="max-h-[420px] overflow-y-auto p-2">
            <Command.Empty className="py-10 text-center">
              <p className="font-display text-[18px] text-ink-700">Nada encontrado.</p>
              <p className="mono-label mt-1">tente outro termo</p>
            </Command.Empty>

            {NAV.map((section) => (
              <Command.Group key={section.label} heading={section.label}>
                {section.items.map((item) => {
                  const Icon = item.icon
                  return (
                    <Command.Item
                      key={item.href}
                      value={`${section.label} ${item.label} ${item.description ?? ''} ${item.href}`}
                      onSelect={() => {
                        onOpenChange(false)
                        router.push(item.href)
                      }}
                      className="group flex items-center gap-3 px-3 py-2.5 rounded-[14px] cursor-pointer"
                    >
                      <Icon
                        size={16}
                        strokeWidth={1.5}
                        className="shrink-0 text-ink-300 group-data-[selected=true]:text-sage-500"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 text-[13px] text-ink-700 truncate">
                          {item.label}
                          {item.live ? (
                            <span className="inline-flex items-center gap-1 mono-label !text-[9.5px]">
                              <span className="w-1.5 h-1.5 rounded-full status-dot-green" aria-hidden />
                              ao vivo
                            </span>
                          ) : null}
                          {item.placeholder ? (
                            <span className="mono-label !text-[9.5px]">em breve</span>
                          ) : null}
                        </div>
                        {item.description ? (
                          <div className="text-[11.5px] text-ink-400 truncate">{item.description}</div>
                        ) : null}
                      </div>
                      <ArrowRight
                        size={13}
                        strokeWidth={1.5}
                        className="text-ink-300 shrink-0 opacity-0 group-data-[selected=true]:opacity-100 transition-opacity duration-mh-fast"
                      />
                    </Command.Item>
                  )
                })}
              </Command.Group>
            ))}
          </Command.List>

          <div className="border-t border-cc-border px-5 py-2.5 flex items-center justify-between text-[11px] text-ink-400">
            <div className="flex items-center gap-4">
              <span className="flex items-center gap-1.5">
                <kbd className="mh-kbd">↑↓</kbd>
                navegar
              </span>
              <span className="flex items-center gap-1.5">
                <kbd className="mh-kbd">↵</kbd>
                abrir
              </span>
              <span className="flex items-center gap-1.5">
                <kbd className="mh-kbd">esc</kbd>
                fechar
              </span>
            </div>
            <span className="mono-label !text-[9.5px]">Mobius Hotel · admin</span>
          </div>
        </Command>
      </div>
    </div>
  )
}
