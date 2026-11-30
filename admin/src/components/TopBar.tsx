'use client'

// Top bar — busca global, indicador de ambiente, menu do usuário.
// Vidro fosco (mh-topbar) colado no topo; o menu abre em glass-strong.
// /login e /forbidden não usam.

import { useState } from 'react'
import { Search, ChevronDown, LogOut } from 'lucide-react'
import { CommandPalette } from '@/components/CommandPalette'
import clsx from 'clsx'

const ENV_LABEL: Record<'prod' | 'staging' | 'local', string> = {
  prod: 'prod',
  staging: 'staging',
  local: 'local',
}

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

  const initial = (email?.trim()[0] ?? '·').toUpperCase()

  return (
    <>
      <header className="h-14 sticky top-0 z-30 mh-topbar flex items-center px-6 gap-4">
        {/* Busca */}
        <button
          onClick={() => setPaletteOpen(true)}
          className="flex items-center gap-2.5 h-9 pl-3.5 pr-2 rounded-full glass-subtle text-[12.5px] text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast ease-mh w-full max-w-md"
          aria-label="Buscar"
        >
          <Search size={14} strokeWidth={1.5} />
          <span className="flex-1 text-left">Buscar páginas…</span>
          <kbd className="mh-kbd">⌘K</kbd>
        </button>

        <div className="ml-auto flex items-center gap-3">
          <span className={envClass} title={`Ambiente: ${env}`}>
            {ENV_LABEL[env]}
          </span>

          {/* Menu do usuário */}
          <div className="relative">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              className="flex items-center gap-2 h-9 pl-1 pr-2.5 rounded-full mh-nav-hover transition-colors duration-mh-fast ease-mh"
            >
              <span className="w-7 h-7 rounded-full mh-avatar flex items-center justify-center font-display text-[13px] leading-none">
                {initial}
              </span>
              <span className="text-[12.5px] text-ink-500 hidden sm:inline max-w-[200px] truncate">
                {email ?? '—'}
              </span>
              <ChevronDown
                size={12}
                strokeWidth={1.5}
                className={clsx('text-ink-300 transition-transform duration-mh-fast', menuOpen && 'rotate-180')}
              />
            </button>

            {menuOpen ? (
              <>
                {/* Backdrop pra fechar */}
                <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 glass-strong !rounded-[18px] p-1.5 z-50 animate-scale-in"
                >
                  <div className="px-3 pt-2 pb-2.5">
                    <p className="cc-kicker mb-1">Conectado como</p>
                    <p className="text-[12.5px] text-ink-700 truncate font-mono">{email ?? '—'}</p>
                  </div>
                  <div className="mx-2 cc-rule" />
                  <form action="/auth/sign-out" method="post" className="pt-1">
                    <button
                      className="w-full flex items-center gap-2 text-left px-3 py-2 rounded-full text-[13px] text-ink-500 hover:text-ink-700 mh-hover"
                      type="submit"
                      role="menuitem"
                    >
                      <LogOut size={14} strokeWidth={1.5} />
                      Sair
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
