#!/usr/bin/env node
/**
 * check-demo-data.mjs — inventário de dados pro hc-demo-01 ANTES de apresentar.
 * Conta rows em cada tabela usada nas telas críticas. Sinaliza ⚠ se vazio.
 */
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

function loadEnv() {
  try {
    const raw = readFileSync('.env.local', 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
      if (m) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  } catch {}
}
loadEnv()

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } },
)
const PROP = 'hc-demo-01'

const TABLES = [
  // Front-office
  { name: 'reservations',         min: 10, criticidade: 'CRÍTICO' },
  { name: 'reservation_items',    min: 10, criticidade: 'CRÍTICO' },
  { name: 'hotel_guests',         min: 8,  criticidade: 'CRÍTICO' },
  { name: 'folios',               min: 5,  criticidade: 'CRÍTICO' },
  { name: 'folio_items',          min: 10, criticidade: 'CRÍTICO' },
  // Inventário
  { name: 'rooms',                min: 8,  criticidade: 'CRÍTICO' },
  { name: 'room_types',           min: 3,  criticidade: 'CRÍTICO' },
  { name: 'rate_plans',           min: 3,  criticidade: 'IMPORTANTE' },
  { name: 'channel_connections',  min: 2,  criticidade: 'IMPORTANTE' },
  // Operação
  { name: 'maintenance_tickets',  min: 5,  criticidade: 'IMPORTANTE' },
  { name: 'housekeeping_tasks',   min: 5,  criticidade: 'IMPORTANTE' },
  { name: 'checklist_templates',  min: 3,  criticidade: 'IMPORTANTE' },
  { name: 'checklist_executions', min: 3,  criticidade: 'IMPORTANTE' },
  { name: 'inventory_items',      min: 10, criticidade: 'IMPORTANTE' },
  { name: 'suppliers',            min: 3,  criticidade: 'IMPORTANTE' },
  { name: 'shopping_items',       min: 3,  criticidade: 'NICE' },
  { name: 'deliveries',           min: 2,  criticidade: 'NICE' },
  // F&B / Spa / Events / Mobius
  { name: 'fb_outlets',           min: 1,  criticidade: 'NICE' },
  { name: 'spa_appointments',     min: 1,  criticidade: 'NICE' },
  { name: 'events',               min: 1,  criticidade: 'NICE' },
  { name: 'laundry_orders',       min: 1,  criticidade: 'NICE' },
  { name: 'lost_and_found',       min: 1,  criticidade: 'NICE' },
  // Financeiro
  { name: 'expenses',             min: 10, criticidade: 'IMPORTANTE' },
  { name: 'purchase_approvals',   min: 3,  criticidade: 'IMPORTANTE' },
  { name: 'capex_projects',       min: 1,  criticidade: 'NICE' },
  { name: 'monthly_budgets',      min: 1,  criticidade: 'IMPORTANTE' },
  // Pessoal/staff
  { name: 'staff_members',        min: 3,  criticidade: 'IMPORTANTE' },
  { name: 'staff_shifts',         min: 5,  criticidade: 'NICE' },
  // CRM
  { name: 'reservation_post_stay_surveys', min: 3, criticidade: 'IMPORTANTE' },
  { name: 'marketing_campaigns',  min: 1,  criticidade: 'NICE' },
  // Sistema
  { name: 'profiles',             min: 2,  criticidade: 'CRÍTICO' },
  { name: 'property_memberships', min: 2,  criticidade: 'CRÍTICO' },
  { name: 'event_log',            min: 10, criticidade: 'IMPORTANTE', noPropertyFilter: true },
  { name: 'notifications',        min: 1,  criticidade: 'NICE' },
  { name: 'documents',            min: 2,  criticidade: 'NICE' },
]

console.log('\n═══════════════════════════════════════════════════════')
console.log(`  INVENTÁRIO DE DADOS · property: ${PROP}`)
console.log('═══════════════════════════════════════════════════════\n')

const results = []
for (const t of TABLES) {
  try {
    let q = sb.from(t.name).select('*', { count: 'exact', head: true })
    if (!t.noPropertyFilter) q = q.eq('property_id', PROP)
    const { count, error } = await q
    if (error) {
      results.push({ ...t, count: 0, error: error.message.slice(0, 50) })
    } else {
      results.push({ ...t, count: count ?? 0 })
    }
  } catch (e) {
    results.push({ ...t, count: 0, error: e.message.slice(0, 50) })
  }
}

const FMT = { reset: '\x1b[0m', red: '\x1b[31m', yellow: '\x1b[33m', green: '\x1b[32m', dim: '\x1b[2m', bold: '\x1b[1m' }

let critFails = 0, importantFails = 0, niceMissing = 0, errors = 0

for (const r of results) {
  const ok = r.count >= r.min
  const sym = ok ? `${FMT.green}✓${FMT.reset}` :
                  r.criticidade === 'CRÍTICO' ? `${FMT.red}✗${FMT.reset}` :
                  r.criticidade === 'IMPORTANTE' ? `${FMT.yellow}⚠${FMT.reset}` :
                                                    `${FMT.dim}○${FMT.reset}`
  const label = r.name.padEnd(28)
  const ratio = `${String(r.count).padStart(4)}/${r.min}`
  const crit = r.criticidade.padEnd(10)
  const err = r.error ? ` ${FMT.dim}· ${r.error}${FMT.reset}` : ''
  console.log(`  ${sym} ${label} ${ratio}  ${FMT.dim}${crit}${FMT.reset}${err}`)
  if (!ok) {
    if (r.criticidade === 'CRÍTICO') critFails++
    else if (r.criticidade === 'IMPORTANTE') importantFails++
    else niceMissing++
  }
  if (r.error) errors++
}

console.log('\n═══════════════════════════════════════════════════════')
console.log(`  ${FMT.red}${critFails} CRÍTICO sem dado${FMT.reset}`)
console.log(`  ${FMT.yellow}${importantFails} IMPORTANTE sem dado${FMT.reset}`)
console.log(`  ${FMT.dim}${niceMissing} NICE sem dado${FMT.reset}`)
if (errors > 0) console.log(`  ${FMT.red}${errors} tabelas com erro de query${FMT.reset}`)
console.log('═══════════════════════════════════════════════════════\n')

if (critFails > 0) {
  console.log(`${FMT.red}${FMT.bold}✗ APRESENTAÇÃO COMPROMETIDA — telas críticas vão renderizar vazias${FMT.reset}\n`)
  process.exit(1)
}
if (importantFails > 5) {
  console.log(`${FMT.yellow}${FMT.bold}⚠ Várias telas terão estado vazio. Considere reseedar antes da apresentação.${FMT.reset}\n`)
  process.exit(2)
}
console.log(`${FMT.green}${FMT.bold}✓ Dados suficientes pra apresentação${FMT.reset}\n`)
