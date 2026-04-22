'use client'

// Top bar — global search trigger, env indicator, user menu.
// Renders inside the app shell; /login and /forbidden don't use it.

import { useState } from 'react'
import { Search, ChevronDown } from 'lucide-react'
import { CommandPalette } from '@/components/CommandPalette'
import clsx from 'clsx'

export function TopBar({
  email,
  env,
}: {
  email: string | null
  env: 'prod' | 'staging' | 'local'
}) {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  const envClass =
    env === 'prod'
      ? 'cc-env-pill-prod'
      : env === 'staging'
      ? 'cc-env-pill-staging'
      : 'cc-env-pill-local'

  return (
    <>
      <header className="h-14 sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-cc-border flex items-center px-6 gap-4">
        {/* Search trigger */}
        <button
          onClick={() => setPaletteOpen(true)}
          className="flex items-center gap-2.5 h-9 px-3 rounded-cc-md border border-cc-border bg-bone-50 text-[12.5px] text-bone-500 hover:border-bone-300 transition duration-cc-fast ease-cc-out w-full max-w-md"
          aria-label="Buscar"
        >
          <Search size={14} strokeWidth={1.5} />
          <span className="flex-1 text-left">Buscar…</span>
          <kbd className="font-mono text-[10px] text-ink-300 bg-white border border-bone-200 rounded px-1.5 py-0.5">
            ⌘K
          </kbd>
        </button>

        <div className="ml-auto flex items-center gap-4">
          <span className={envClass} title={`Environment: ${env}`}>
            {env}
          </span>

          {/* User menu */}
          <div className="relative">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="flex items-center gap-2 h-9 px-3 rounded-cc-md hover:bg-bone-100 transition duration-cc-fast ease-cc-out"
            >
              <div className="w-6 h-6 rounded-full bg-sage-500 flex items-center justify-center">
                <span className="cc-logo-monogram text-white text-[9px] leading-none pt-[1px]">
                  cc
                </span>
              </div>
              <span className="text-[13px] text-ink-500 hidden sm:inline max-w-[180px] truncate">
                {email ?? '—'}
              </span>
              <ChevronDown size={12} strokeWidth={1.5} className="text-ink-300" />
            </button>

            {menuOpen ? (
              <>
                {/* Backdrop to close */}
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setMenuOpen(false)}
                />
                <div
                  className={clsx(
                    'absolute right-0 mt-2 w-56 cc-card p-1.5 z-50',
                    'animate-in fade-in duration-cc-base',
                  )}
                >
                  <div className="px-3 py-2 border-b border-cc-border">
                    <p className="cc-kicker mb-1">Logado como</p>
                    <p className="text-[13px] text-ink-500 truncate">{email ?? '—'}</p>
                  </div>
                  <form action="/auth/sign-out" method="post" className="pt-1">
                    <button
                      className="w-full text-left px-3 py-2 rounded-cc-sm text-[13px] text-ink-500 hover:bg-bone-100 transition"
                      type="submit"
                    >
                      Sair da conta
                    </button>
                  </form>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </header>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </>
  )
}
