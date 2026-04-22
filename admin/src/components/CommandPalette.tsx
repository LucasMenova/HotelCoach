'use client'

// Command palette — Cmd+K or clicked from the topbar search trigger.
// For Phase 1 it surfaces the static navigation items. Phase 2 will
// add dynamic entries from the entity browser (tables, users, properties).

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Command } from 'cmdk'
import { NAV } from '@/lib/nav'
import { ArrowRight } from 'lucide-react'

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const router = useRouter()

  // Global Cmd+K / Ctrl+K shortcut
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
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[15vh] px-4 bg-ink-700/40 backdrop-blur-sm"
      onClick={() => onOpenChange(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg cc-card shadow-cc-lg overflow-hidden animate-in fade-in slide-in-from-top-4 duration-cc-base"
      >
        <Command label="Command palette" className="w-full">
          <div className="border-b border-cc-border px-4">
            <Command.Input
              placeholder="Buscar páginas, entidades, pessoas…"
              className="w-full bg-transparent py-4 text-[14px] text-ink-500 placeholder:text-bone-500 focus:outline-none"
              autoFocus
            />
          </div>

          <Command.List className="max-h-[420px] overflow-y-auto p-2">
            <Command.Empty className="py-8 text-center text-[13px] text-cc-text-muted">
              Nada encontrado.
            </Command.Empty>

            {NAV.map((section) => (
              <Command.Group
                key={section.label}
                heading={section.label}
                className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-2 [&_[cmdk-group-heading]]:cc-kicker"
              >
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
                      className="flex items-center gap-3 px-3 py-2.5 rounded-cc-sm cursor-pointer data-[selected=true]:bg-sage-50 data-[selected=true]:text-sage-600 transition duration-cc-fast"
                    >
                      <Icon size={15} strokeWidth={1.5} className="shrink-0 text-ink-400" />
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] text-ink-500 truncate">
                          {item.label}
                          {item.live ? (
                            <span className="ml-2 text-[10px] text-clay-300 font-mono uppercase">live</span>
                          ) : null}
                          {item.placeholder ? (
                            <span className="ml-2 text-[10px] text-bone-500 font-mono uppercase">em breve</span>
                          ) : null}
                        </div>
                        {item.description ? (
                          <div className="text-[11.5px] text-cc-text-muted truncate">
                            {item.description}
                          </div>
                        ) : null}
                      </div>
                      <ArrowRight size={12} strokeWidth={1.5} className="text-bone-400 shrink-0" />
                    </Command.Item>
                  )
                })}
              </Command.Group>
            ))}
          </Command.List>

          <div className="border-t border-cc-border bg-bone-50 px-4 py-2.5 flex items-center justify-between text-[11px] text-bone-500">
            <div className="flex items-center gap-4">
              <span className="flex items-center gap-1.5">
                <kbd className="font-mono bg-white border border-bone-200 rounded px-1 py-0.5 text-[10px]">↑↓</kbd>
                navegar
              </span>
              <span className="flex items-center gap-1.5">
                <kbd className="font-mono bg-white border border-bone-200 rounded px-1 py-0.5 text-[10px]">↵</kbd>
                abrir
              </span>
              <span className="flex items-center gap-1.5">
                <kbd className="font-mono bg-white border border-bone-200 rounded px-1 py-0.5 text-[10px]">esc</kbd>
                fechar
              </span>
            </div>
            <span className="font-mono">cmd palette</span>
          </div>
        </Command>
      </div>
    </div>
  )
}
