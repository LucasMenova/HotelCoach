'use client'

// Fixed left sidebar. Casa Coach brand v2 — bone-50 surface, ink-300 idle
// text, sage active accent. Groups are uppercase kickers; items are 13px
// regular with 15px icons. Placeholder items render dimmer + an italic
// clay tick mark to signal "not yet".

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import clsx from 'clsx'
import { Logo } from '@/components/Logo'
import { NAV } from '@/lib/nav'

export function Sidebar() {
  const pathname = usePathname()

  return (
    <aside className="w-[232px] shrink-0 bg-bone-50 border-r border-cc-border flex flex-col h-screen sticky top-0">
      {/* Brand mark */}
      <div className="px-5 pt-6 pb-5 border-b border-cc-border">
        <Link href="/" className="inline-flex">
          <Logo layout="horizontal" size="sm" subtitle="Admin · v2" />
        </Link>
      </div>

      {/* Nav — scrollable */}
      <nav className="flex-1 overflow-y-auto px-3 py-5">
        {NAV.map((section) => (
          <div key={section.label} className="mb-6 last:mb-0">
            <p className="cc-kicker px-3 mb-2">{section.label}</p>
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
                        'flex items-center gap-3 px-3 py-2 rounded-cc-sm text-[13px] transition duration-cc-fast ease-cc-out',
                        active
                          ? 'bg-sage-50 text-sage-600 font-medium'
                          : 'text-ink-300 hover:bg-bone-100 hover:text-ink-500',
                        item.placeholder && !active && 'opacity-70',
                      )}
                      aria-current={active ? 'page' : undefined}
                    >
                      <Icon size={15} strokeWidth={1.5} className="shrink-0" />
                      <span className="flex-1 truncate">{item.label}</span>
                      {item.live && !active ? (
                        <span
                          className="w-1.5 h-1.5 rounded-full animate-pulse"
                          style={{ background: '#CC8B62' }}
                          aria-label="live"
                        />
                      ) : null}
                      {item.placeholder && !active ? (
                        <span className="cc-num text-[13px] italic" aria-label="em breve">
                          ·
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

      {/* Footer */}
      <div className="px-5 py-4 border-t border-cc-border">
        <p className="font-mono text-[10px] text-bone-500 leading-relaxed">
          v2.0 · abril 2026
          <br />
          <span className="text-bone-400">casa-coach · interno</span>
        </p>
      </div>
    </aside>
  )
}
