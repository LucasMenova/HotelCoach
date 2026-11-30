// Types + helpers for the schema-driven entity discovery layer.
//
// Every public table carries a JSON COMMENT (see migration 013) that
// declares how the admin should render it. The admin reads these via
// `admin_list_entities()` and keeps zero hardcoded table metadata in
// this codebase. Add a new table + COMMENT ON TABLE and it shows up in
// /entities on next request.

import {
  Activity,
  BadgeCheck,
  BarChart3,
  Bed,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  Check,
  ClipboardCheck,
  Database,
  Dumbbell,
  FileText,
  Gauge,
  Grid2x2,
  HardHat,
  Heart,
  KeyRound,
  ListChecks,
  ListTodo,
  Newspaper,
  Package,
  PiggyBank,
  Receipt,
  ScrollText,
  Settings,
  ShoppingCart,
  Store,
  Tags,
  TrendingUp,
  Truck,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  UtensilsCrossed,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react'

export type EntityDomain =
  | 'finance'
  | 'operations'
  | 'wellness'
  | 'people'
  | 'platform'

export type EntityMetadata = {
  domain?: EntityDomain
  label?: string
  icon?: string
  description?: string
  display_fields?: string[]
  order_by?: string
  pii?: boolean
}

export type EntitySummary = {
  table_name: string
  metadata: EntityMetadata | null
  row_count_estimate: number
  total_bytes: number
}

export type EntityColumn = {
  column_name: string
  data_type: string
  is_nullable: boolean
  column_default: string | null
  ordinal_position: number
  is_primary_key: boolean
}

// Icon lookup — Lucide component names referenced by JSON metadata.
// Keep this aligned with the icons mentioned in migration 013.
const ICON_MAP: Record<string, LucideIcon> = {
  Activity,
  BadgeCheck,
  BarChart3,
  Bed,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  Check,
  ClipboardCheck,
  Database,
  Dumbbell,
  FileText,
  Gauge,
  Grid2x2,
  HardHat,
  Heart,
  KeyRound,
  ListChecks,
  ListTodo,
  Newspaper,
  Package,
  PiggyBank,
  Receipt,
  ScrollText,
  Settings,
  ShoppingCart,
  Store,
  Tags,
  TrendingUp,
  Truck,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  UtensilsCrossed,
  Wrench,
  Zap,
}

export function iconFor(metadata?: EntityMetadata | null): LucideIcon {
  if (metadata?.icon && ICON_MAP[metadata.icon]) return ICON_MAP[metadata.icon]
  return Database
}

export const DOMAIN_ORDER: EntityDomain[] = [
  'finance',
  'operations',
  'wellness',
  'people',
  'platform',
]

export const DOMAIN_LABELS: Record<EntityDomain, string> = {
  finance: 'Finance',
  operations: 'Operations',
  wellness: 'Wellness',
  people: 'People',
  platform: 'Platform',
}

// Accent per domain — paleta Möbius. O ponto carrega a identidade; o
// texto fica em tinta de texto (petróleo), nunca na cor da série.
export const DOMAIN_ACCENT: Record<EntityDomain, string> = {
  finance: 'text-ink-700',
  operations: 'text-ink-700',
  wellness: 'text-ink-700',
  people: 'text-ink-700',
  platform: 'text-ink-700',
}

export const DOMAIN_DOT: Record<EntityDomain, string> = {
  finance: 'bg-sage-500',
  operations: 'bg-clay-400',
  wellness: 'bg-sage-300',
  people: 'bg-ink-400',
  platform: 'bg-bone-400',
}

export function prettyBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let n = bytes / 1024
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i++
  }
  return `${n.toFixed(n >= 10 ? 0 : 1)} ${units[i]}`
}

export function prettyCount(n: number): string {
  // Postgres returns reltuples = -1 for tables that have never been
  // ANALYZEd. Show "—" so users don't read a negative row count.
  if (n < 0) return '—'
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)} k`
  return `${(n / 1_000_000).toFixed(1)} M`
}

// Parses `order_by` of the form `col asc, col2 desc` into an array of
// { column, ascending } pairs. Safe fallback to [] if malformed.
export function parseOrderBy(
  orderBy?: string,
): Array<{ column: string; ascending: boolean }> {
  if (!orderBy) return []
  return orderBy
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((clause) => {
      const [col, dir] = clause.split(/\s+/)
      return { column: col, ascending: (dir ?? 'asc').toLowerCase() !== 'desc' }
    })
}
