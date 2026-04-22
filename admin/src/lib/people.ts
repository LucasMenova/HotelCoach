// Shared role colors + helpers used across /users and /properties.

export type Role = 'owner' | 'manager' | 'staff' | 'guest' | string

export const ROLE_ACCENT: Record<string, string> = {
  owner: 'text-sage-600 bg-sage-50 border-sage-100',
  manager: 'text-clay-500 bg-clay-50 border-clay-100',
  staff: 'text-ink-500 bg-bone-100 border-bone-200',
  guest: 'text-ink-400 bg-bone-50 border-bone-200',
}

export function roleClass(role: string | null | undefined): string {
  if (!role) return 'text-ink-400 bg-bone-50 border-bone-200'
  return ROLE_ACCENT[role] ?? 'text-ink-400 bg-bone-50 border-bone-200'
}

// Two initials, first letter of first word + first of last word.
export function initials(name: string | null | undefined): string {
  if (!name) return '??'
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}
