'use client'

// Sidebar — Mobius Hotel Admin · trilho de vidro flutuante.
// Painel liquid glass destacado da borda (12px), item ativo em pílula de
// vidro com ícone verdigris e ponto ember. Grupos em kicker mono; itens
// "em breve" ficam esmaecidos com selo mono. Itens ao vivo ganham ponto
// verde pulsante. Rodapé: tema claro/escuro e modo de efeitos.

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import clsx from 'clsx'
import { Logo } from '@/components/Logo'
import { AppearanceToggle } from '@/components/Appearance'
import { NAV } from '@/lib/nav'

export function Sidebar() {
  const pathname = usePathname()

  return (
    <aside className="w-[256px] shrink-0 h-screen sticky top-0 p-3 flex">
      <div className="mh-rail flex flex-col w-full min-h-0">
        {/* Lockup */}
        <div className="h-[72px] flex items-center px-5 shrink-0">
          <Link href="/" aria-label="Mobius Hotel Admin" className="inline-flex rounded-full">
            <Logo layout="horizontal" size="sm" descriptor="Admin" animated />
          </Link>
        </div>
        <div className="mx-5 cc-rule" />

        {/* Nav — rolável */}
        <nav className="flex-1 min-h-0 overflow-y-auto px-2.5 py-4">
          {NAV.map((section) => (
            <div key={section.label} className="mb-5 last:mb-0">
              <p className="cc-kicker px-3 mb-1.5">{section.label}</p>
              <ul className="space-y-0.5">
                {section.items.map((item) => {
                  const active =
                    item.href === '/'
                      ? pathname === '/'
                      : pathname === item.href || pathname.startsWith(item.href + '/')
                  const Icon = item.icon
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={clsx(
                          'group relative flex items-center gap-2.5 px-3 py-[7px] rounded-full text-[13px]',
                          'transition-colors duration-mh-fast ease-mh',
                          active
                            ? 'mh-nav-pill text-ink-700 font-medium'
                            : 'border border-transparent mh-nav-hover text-ink-400 hover:text-ink-700',
                          item.placeholder && !active && 'opacity-60',
                        )}
                        aria-current={active ? 'page' : undefined}
                      >
                        <Icon
                          size={15}
                          strokeWidth={1.5}
                          className={clsx(
                            'shrink-0 transition-transform duration-mh-base ease-mh-spring group-hover:scale-110',
                            active ? 'text-sage-500' : 'text-ink-300',
                          )}
                        />
                        <span className="flex-1 truncate">{item.label}</span>
                        {active ? (
                          <span
                            aria-hidden
                            className="h-1.5 w-1.5 rounded-full bg-clay-400 shadow-[0_0_10px_rgba(217,98,28,0.8)]"
                          />
                        ) : item.live ? (
                          <span
                            className="h-1.5 w-1.5 rounded-full status-dot-green animate-pulse-gentle"
                            aria-label="ao vivo"
                          />
                        ) : item.placeholder ? (
                          <span className="mono-label !text-[9px] !tracking-[0.1em]" aria-label="em breve">
                            breve
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Rodapé */}
        <div className="mx-5 cc-rule" />
        <div className="px-3 pt-2.5 pb-3 space-y-2">
          <AppearanceToggle />
          <p className="px-2 mono-label !text-[9.5px] leading-relaxed">
            Mobius Hotel · interno
            <br />
            <span className="text-ink-300">admin v2.0</span>
          </p>
        </div>
      </div>
    </aside>
  )
}
