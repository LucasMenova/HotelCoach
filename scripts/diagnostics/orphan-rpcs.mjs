#!/usr/bin/env node
// Diagnóstico 1.12 — "nenhuma RPC sem consumidor fora de uma allowlist".
//
//   node scripts/diagnostics/orphan-rpcs.mjs            # migrations <= 118
//   node scripts/diagnostics/orphan-rpcs.mjs --max 999  # todas
//
// Uma função conta como consumida quando aparece em .rpc('nome') no app,
// no admin, nas edge functions ou em scripts; quando é chamada por outra
// função/trigger/policy SQL; ou quando está na ALLOWLIST abaixo com motivo.
// Funções removidas com DROP FUNCTION depois da última definição são
// ignoradas. Sai com código 1 se sobrar órfã.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('../..', import.meta.url).pathname
const maxArg = process.argv.indexOf('--max')
const MAX = maxArg > 0 ? Number(process.argv[maxArg + 1]) : 118

// nome → motivo (dono/escopo). Revisar a cada sprint.
const ALLOWLIST = {
  waitlist_promote: 'página de lista de espera (agente de reservas/canais)',
  validate_los_for_rate_plan: 'criação de reserva e motor direto (agentes de reservas e /book)',
  fnrh_export_period: 'FNRH Digital (agente fiscal, migration 110)',
  fnrh_mark_guest_sent: 'FNRH Digital (agente fiscal, migration 110)',
  post_taxes_on_folio_item: 'impostos no folio (agente fiscal)',
  night_audit_lock_status: 'motivo da transição bloqueada em reservations/[id] (agente de reservas)',
  admin_finance_dashboard: 'workspace admin/ (observabilidade, fora do app)',
  admin_operations_dashboard: 'workspace admin/ (observabilidade, fora do app)',
  admin_people_dashboard: 'workspace admin/ (observabilidade, fora do app)',
  night_audit_due_properties: 'cron /api/cron/night-audit (service role)',
  night_audit_run_scheduled: 'cron /api/cron/night-audit (service role)',
  documents_expiry_sweep: 'cron /api/cron/night-audit (service role)',
}

function walk(dir, exts, out = []) {
  let entries = []
  try { entries = readdirSync(dir) } catch { return out }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, exts, out)
    else if (exts.some(e => name.endsWith(e))) out.push(p)
  }
  return out
}

const migDir = join(ROOT, 'supabase/migrations')
const migrations = readdirSync(migDir).filter(f => f.endsWith('.sql') && Number(f.split('_')[0]) <= MAX).sort()
const defs = new Map() // name → last index defined
const drops = new Map()
let sqlAll = ''
migrations.forEach((f, i) => {
  const sql = readFileSync(join(migDir, f), 'utf8')
  sqlAll += '\n' + sql
  for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_0-9]+)/gi)) defs.set(m[1].toLowerCase(), i)
  for (const m of sql.matchAll(/drop\s+function\s+(?:if\s+exists\s+)?(?:public\.)?([a-z_0-9]+)/gi)) drops.set(m[1].toLowerCase(), i)
})

const code = ['src', 'admin/src', 'supabase/functions', 'scripts']
  .flatMap(d => walk(join(ROOT, d), ['.ts', '.tsx', '.mjs', '.js', '.sql']))
  .filter(p => !p.includes('/diagnostics/orphan-rpcs'))
  .map(p => readFileSync(p, 'utf8')).join('\n')

const orphans = []
for (const [name, idx] of defs) {
  if ((drops.get(name) ?? -1) > idx) continue
  if (ALLOWLIST[name]) continue
  // .rpc('nome') ou wrappers que recebem o nome como string ('nome').
  if (new RegExp(`['"\`]${name}['"\`]`).test(code)) continue
  // Função de trigger.
  if (new RegExp(`execute\\s+(function|procedure)\\s+(public\\.)?${name}\\b`, 'i').test(sqlAll)) continue
  // Chamada por outra função, trigger ou policy: aparece além das linhas
  // de definição/GRANT/REVOKE/COMMENT/DROP.
  const refs = (sqlAll.match(new RegExp(`\\b${name}\\b`, 'g')) ?? []).length
  const own = (sqlAll.match(new RegExp(`(function|grant[^;]*on function|revoke[^;]*on function|comment on function|drop function[^;]*)\\s+(public\\.)?${name}\\b`, 'gi')) ?? []).length
  if (refs > own) continue
  orphans.push(name)
}

orphans.sort()
console.log(`migrations <= ${MAX}: ${defs.size} funções · allowlist ${Object.keys(ALLOWLIST).length} · órfãs ${orphans.length}`)
for (const o of orphans) console.log(`  ✗ ${o}`)
if (orphans.length === 0) console.log('✓ nenhuma RPC sem consumidor fora da allowlist')
process.exit(orphans.length ? 1 : 0)
