// Shared role colors + helpers used across /users and /properties.
// Devolve classes de chip (mh-chip-*, globals.css) — o call-site soma
// `mh-chip`. Tons Möbius com par claro/escuro já resolvido no CSS.

export type Role = 'owner' | 'manager' | 'staff' | 'guest' | string

export const ROLE_ACCENT: Record<string, string> = {
  owner: 'mh-chip-ok',
  manager: 'mh-chip-ink',
  staff: '',
  guest: 'mh-chip-muted',
}

export function roleClass(role: string | null | undefined): string {
  if (!role) return 'mh-chip-muted'
  return ROLE_ACCENT[role] ?? 'mh-chip-muted'
}

// Two initials, first letter of first word + first of last word.
export function initials(name: string | null | undefined): string {
  if (!name) return '??'
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}
