// Single source of truth for the admin sidebar + command palette.
// Pages live at the paths declared here. `placeholder: true` means the
// route shows an "em breve" card today and is on the roadmap.
//
// Sidebar is organized for the tech + product team (primary users):
//   Visão geral  — home with tech/product KPIs
//   Produto      — product analytics, auto-detected insights
//   Engenharia   — platform health, errors, cron
//   Dados        — schema explorer + customer-centric views (users, properties)
//   Ops          — live event stream + job console
//   Ferramentas  — SQL, OCR, seed, export (Phase 6)

import {
  Home,
  Activity,
  LineChart,
  Gauge,
  Lightbulb,
  Database,
  UserRound,
  Building2,
  Clock,
  FileText,
  AlertTriangle,
  Terminal,
  ScanLine,
  Download,
  Sprout,
  type LucideIcon,
} from 'lucide-react'

export type NavItem = {
  href: string
  label: string
  icon: LucideIcon
  description?: string
  placeholder?: boolean
  live?: boolean
  kbd?: string
}

export type NavSection = {
  label: string
  items: NavItem[]
}

export const NAV: NavSection[] = [
  {
    label: 'Visão geral',
    items: [
      { href: '/', label: 'Home', icon: Home, description: 'Estado do produto agora', kbd: 'g h' },
    ],
  },
  {
    label: 'Produto',
    items: [
      {
        href: '/product',
        label: 'Product analytics',
        icon: LineChart,
        description: 'DAU/WAU/MAU · funil · cohort · features',
        kbd: 'g p',
      },
      {
        href: '/insights',
        label: 'Insights',
        icon: Lightbulb,
        description: 'Sinais detectados automaticamente',
        kbd: 'g i',
      },
    ],
  },
  {
    label: 'Engenharia',
    items: [
      {
        href: '/engineering',
        label: 'Platform health',
        icon: Gauge,
        description: 'Erros · cron · DB · throughput',
        kbd: 'g e',
      },
      {
        href: '/ops/events',
        label: 'Eventos',
        icon: Activity,
        live: true,
        description: 'Feed ao vivo · Realtime',
        kbd: 'g o e',
      },
      {
        href: '/ops/jobs',
        label: 'Jobs',
        icon: Clock,
        description: 'Cron · status · disparo manual',
        kbd: 'g o j',
      },
      {
        href: '/ops/logs',
        label: 'Logs',
        icon: FileText,
        placeholder: true,
        description: 'Edge Function logs',
      },
      {
        href: '/ops/errors',
        label: 'Erros',
        icon: AlertTriangle,
        placeholder: true,
        description: 'Agregado 24h / 7d',
      },
    ],
  },
  {
    label: 'Dados',
    items: [
      {
        href: '/entities',
        label: 'Entidades',
        icon: Database,
        description: 'Grid pra toda tabela do schema',
        kbd: 'g d',
      },
      {
        href: '/users',
        label: 'Pessoas',
        icon: UserRound,
        description: 'Perfis + memberships + impersonação',
      },
      {
        href: '/properties',
        label: 'Propriedades',
        icon: Building2,
        description: 'Customers · drill-down por propriedade',
      },
    ],
  },
  {
    label: 'Ferramentas',
    items: [
      {
        href: '/tools/sql',
        label: 'SQL Console',
        icon: Terminal,
        description: 'SELECT ad-hoc + saved queries',
        kbd: 'g t s',
      },
      {
        href: '/tools/ocr',
        label: 'OCR',
        icon: ScanLine,
        description: 'Testbench de recibos (Claude Vision)',
      },
      {
        href: '/tools/seed',
        label: 'Seed demo',
        icon: Sprout,
        description: 'Popular propriedade com dados fake',
      },
      {
        href: '/tools/export',
        label: 'Export',
        icon: Download,
        description: 'CSV por tabela + atalho SQL',
      },
    ],
  },
]

export function flatNav(): NavItem[] {
  return NAV.flatMap((s) => s.items)
}
