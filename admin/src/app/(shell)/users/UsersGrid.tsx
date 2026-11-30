'use client'

// Client component — handles the search box + role/admin filters.
// Profile count is low (~dozens), so we filter in-memory rather than
// bouncing to the server on each keystroke.

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Filter, Search, Shield, ShieldCheck } from 'lucide-react'
import { initials, roleClass } from '@/lib/people'
import clsx from 'clsx'
import type { ProfileRow } from './page'

export function UsersGrid({ profiles }: { profiles: ProfileRow[] }) {
  const [query, setQuery] = useState('')
  const [role, setRole] = useState<string>('')
  const [showInactive, setShowInactive] = useState(false)
  const [adminsOnly, setAdminsOnly] = useState(false)

  const roles = useMemo(() => {
    const s = new Set<string>()
    for (const p of profiles) s.add(p.role)
    return Array.from(s).sort()
  }, [profiles])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return profiles.filter((p) => {
      if (!showInactive && !p.active) return false
      if (adminsOnly && !p.is_admin) return false
      if (role && p.role !== role) return false
      if (q) {
        const blob = [p.name, p.email, p.role, p.staff_role, p.property_id, p.id]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!blob.includes(q)) return false
      }
      return true
    })
  }, [profiles, query, role, showInactive, adminsOnly])

  return (
    <>
      {/* Controls */}
      <div className="flex items-center flex-wrap gap-3 mb-4">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search
            size={13}
            strokeWidth={1.5}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10"
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="cc-input !pl-9 !rounded-full"
            placeholder="Nome, email, role, propriedade…"
          />
        </div>

        <select
          value={role}
          onChange={(e) => setRole(e.target.value)}
          className="cc-input !rounded-full max-w-[180px]"
        >
          <option value="">Todos os papéis</option>
          {roles.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>

        <label className="inline-flex items-center gap-2 text-[12px] text-ink-600 cursor-pointer">
          <input
            type="checkbox"
            checked={adminsOnly}
            onChange={(e) => setAdminsOnly(e.target.checked)}
            className="w-3.5 h-3.5 accent-sage-500"
          />
          só admins
        </label>

        <label className="inline-flex items-center gap-2 text-[12px] text-ink-600 cursor-pointer">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
            className="w-3.5 h-3.5 accent-sage-500"
          />
          incluir inativos
        </label>

        <div className="ml-auto text-[11px] font-mono text-ink-400 tabular-nums">
          {filtered.length} / {profiles.length}
        </div>
      </div>

      {/* Grid */}
      <div className="cc-card overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <p className="font-display text-[20px] text-ink-700 mb-1">
              Nenhum perfil encontrado<em className="text-clay-400 not-italic">.</em>
            </p>
            <p className="mono-label inline-flex items-center gap-1.5">
              <Filter size={11} strokeWidth={1.5} /> ajuste os filtros
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-cc-border">
            {filtered.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/users/${encodeURIComponent(p.id)}`}
                  className="flex items-center gap-4 px-5 py-3 mh-row group"
                >
                  <div
                    className={clsx(
                      'w-9 h-9 rounded-full shrink-0 flex items-center justify-center font-mono text-[11.5px]',
                      p.is_admin ? 'mh-avatar' : 'bg-sage-500/10 text-sage-600 ring-1 ring-sage-500/20',
                      !p.active && 'opacity-40',
                    )}
                  >
                    {p.is_admin ? (
                      <ShieldCheck size={14} strokeWidth={1.5} />
                    ) : (
                      initials(p.name)
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="font-display text-[15.5px] text-ink-700 truncate">
                        {p.name}
                      </span>
                      <span
                        className={`mh-chip ${roleClass(
                          p.role,
                        )}`}
                      >
                        {p.role}
                      </span>
                      {p.is_admin ? (
                        <span className="mh-chip mh-chip-warn">
                          <Shield size={10} strokeWidth={1.5} />
                          admin
                        </span>
                      ) : null}
                      {!p.active ? (
                        <span className="mh-chip mh-chip-muted">inativo</span>
                      ) : null}
                    </div>
                    <div className="text-[11px] text-ink-400 font-mono mt-0.5 truncate">
                      {p.email ?? '—'} · {p.property_id ?? 'sem propriedade'}
                    </div>
                  </div>

                  <ArrowUpRight
                    size={14}
                    strokeWidth={1.5}
                    className="text-ink-300 group-hover:text-ink-700 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 transition duration-mh-fast ease-mh shrink-0"
                  />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
