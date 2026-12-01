// Smoke completo Mobius Hotel · fixtures consolidados
//
// Adaptado do Casa em 25/05. Diferenças:
//   - PROPERTY: hc-demo-01 (Hotel) em vez de sp-alphaville (Casa)
//   - SUPABASE: ymqzvsfxwesqahburpvr (Hotel) em vez do projeto Casa
//   - ACCOUNTS: Lucas + Diego (sócios provisionados no Hotel)
//   - SMOKE_SANDBOX: Hotel ainda não tem sandbox dedicado;
//     usamos hc-demo-01 com prefixo `smoke-` em IDs pra cleanup seguro
//   - Hotel não tem role `financial` (só owner/manager/staff/guest);
//     o que era /financial no Casa é /manager/financial aqui

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

function loadEnvLocal() {
  try {
    const path = join(__dirname, '..', '..', '..', '.env.local')
    const content = readFileSync(path, 'utf8')
    for (const line of content.split('\n')) {
      const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/\/$/, '')
    }
  } catch {}
}
loadEnvLocal()

export const PROD_URL = process.env.E2E_BASE_URL ?? 'https://domus-nu-three.vercel.app'
export const PROPERTY = 'hc-demo-01'
export const SUPABASE_PROJECT = 'ymqzvsfxwesqahburpvr'
export const SUPABASE_URL = `https://${SUPABASE_PROJECT}.supabase.co`

export const SUPABASE_PUBLIC_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  ''

export const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY ?? ''

// Sandbox: usa hc-demo-01 com IDs prefixados `smoke-*`. Cleanup
// automático no final de cada camada via WHERE id LIKE 'smoke-%'.
// Quando hotelaria real chegar, replicar sandbox dedicado.
export const SMOKE_PREFIX = 'smoke-'

// Senhas só por ambiente (E2E_OWNER_PASSWORD / E2E_OWNER_ALT_PASSWORD); as
// antigas ficaram no histórico do git e foram rotacionadas.
export const ACCOUNTS = {
  owner: {
    email: 'lucas@hotelcoach.dev',
    password: process.env.E2E_OWNER_PASSWORD ?? '',
    name: 'Lucas (founder)',
    role: 'owner',
    landingPath: '/owner',
  },
  ownerAlt: {
    email: 'diego@menova.tech',
    password: process.env.E2E_OWNER_ALT_PASSWORD ?? '',
    name: 'Diego Menova',
    role: 'owner',
    landingPath: '/owner',
  },
  manager: {
    // Hotel sandbox: usa Lucas como proxy de manager (também tem acesso).
    // Quando houver demo.manager@hc.dev seedado, substituir.
    email: 'lucas@hotelcoach.dev',
    password: process.env.E2E_OWNER_PASSWORD ?? '',
    name: 'Lucas (manager proxy)',
    role: 'owner',
    landingPath: '/manager',
  },
  staff: {
    // idem — Lucas faz proxy enquanto não houver seed dedicado
    email: 'lucas@hotelcoach.dev',
    password: process.env.E2E_OWNER_PASSWORD ?? '',
    name: 'Lucas (staff proxy)',
    role: 'owner',
    landingPath: '/staff',
  },
}

// Outras properties pra teste de RLS cross-property leak.
// Hotel hoje tem só hc-demo-01 em produção; usamos um ID
// FAKE pra confirmar que RLS bloqueia escrita em property
// não-membership.
export const OTHER_PROPERTIES = ['hc-fake-99', 'sp-alphaville', 'rj-buzios']

// Tabelas hotelaria pra drift/eventlog/RLS tests
export const HOTEL_TABLES = [
  'reservations', 'reservation_items', 'rooms', 'room_types',
  'maintenance_tickets', 'housekeeping_tasks', 'inventory_items',
  'expenses', 'purchase_approvals', 'capex_projects',
  'guests', 'hotel_guests', 'folios', 'folio_items',
  'checklists', 'checklist_templates', 'checklist_executions',
  'staff_members', 'staff_shifts', 'time_clock_entries',
  'event_log', 'notifications', 'property_memberships',
  'profiles',
]

// Páginas críticas que o smoke 02-ui-by-role bate
export const CRITICAL_PAGES = {
  owner: ['/owner', '/owner/approvals', '/owner/financial', '/owner/digest', '/owner/readiness'],
  manager: [
    '/manager', '/manager/today', '/manager/reservations', '/manager/rooms',
    '/manager/rates', '/manager/channels', '/manager/guests', '/manager/checklists',
    '/manager/tasks', '/manager/maintenance', '/manager/housekeeping',
    '/manager/inventory', '/manager/shopping', '/manager/deliveries',
    '/manager/suppliers', '/manager/staff', '/manager/financial',
    '/manager/billing', '/manager/cash-close', '/manager/night-audit',
    '/manager/reports', '/manager/forecast', '/manager/audit',
    '/manager/fb', '/manager/spa', '/manager/events', '/manager/mobius',
    '/manager/laundry', '/manager/lost-found', '/manager/pre-checkins',
    '/manager/waitlist', '/manager/rooming-list', '/manager/yearly-map',
    '/manager/timeline', '/manager/groups', '/manager/corporate',
    '/manager/reviews', '/manager/campaigns', '/manager/network',
    '/manager/documents', '/manager/preferences', '/manager/chat',
    '/manager/yield',
  ],
  staff: ['/staff', '/staff/tasks', '/staff/tickets', '/staff/chat'],
}

// Páginas LGPD públicas (não precisam auth)
export const PUBLIC_PAGES = ['/privacy', '/terms', '/login', '/forbidden']
