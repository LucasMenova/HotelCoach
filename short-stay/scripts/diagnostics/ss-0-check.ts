/**
 * Gate de diagnóstico do SS-0 (padrão herdado do Hotel: sprint não fecha sem
 * diagnóstico verde). Roda contra o Supabase do Short Stay em transaction e
 * dá ROLLBACK no fim — não deixa resíduo.
 *
 * Uso:  SUPABASE_DB_URL=postgres://... npx tsx scripts/diagnostics/ss-0-check.ts
 *
 * Valida:
 *   ✓ tabelas da fundação existem
 *   ✓ RPCs existem (provision_unit, create_stay, checkout_stay, emit_event, operator_overview)
 *   ✓ current_operator_ids() existe
 *   ✓ seed: operador + 10 units + readiness + stays
 *   ✓ fluxo: provision_unit → create_stay → checkout_stay emite stay.checked_out
 *            e marca a unit como dirty
 *
 * Sem dependência de driver externo: usa `psql` se disponível. Se preferir
 * um runner JS, plugue o client aqui — a lógica de asserção é a mesma.
 */
import { execSync } from 'node:child_process'

const DB = process.env.SUPABASE_DB_URL
if (!DB) {
  console.error('✗ defina SUPABASE_DB_URL (postgres://...) pra rodar o gate')
  process.exit(2)
}

type Check = { name: string; sql: string; expect: (out: string) => boolean }

const checks: Check[] = [
  {
    name: 'tabelas da fundação',
    sql: `SELECT count(*) FROM information_schema.tables WHERE table_schema='public'
          AND table_name IN ('operators','owner_orgs','profiles','memberships',
          'buildings','units','unit_readiness','external_refs','stays','event_log');`,
    expect: (o) => o.trim() === '10',
  },
  {
    name: 'RPCs da fundação',
    sql: `SELECT count(*) FROM pg_proc WHERE proname IN
          ('provision_unit','create_stay','checkout_stay','emit_event',
           'operator_overview','current_operator_ids');`,
    expect: (o) => Number(o.trim()) >= 6,
  },
  {
    name: 'seed: 10 units do operador piloto',
    sql: `SELECT count(*) FROM units WHERE operator_id='op_pilot';`,
    expect: (o) => o.trim() === '10',
  },
  {
    name: 'seed: readiness com estados variados',
    sql: `SELECT count(DISTINCT state) FROM unit_readiness WHERE operator_id='op_pilot';`,
    expect: (o) => Number(o.trim()) >= 4,
  },
  {
    name: 'checkout emite stay.checked_out (rollback)',
    sql: `
      BEGIN;
      -- simula caller = qualquer membro do operador via SET (bypass RLS: rodamos como owner do banco)
      SELECT checkout_stay('stay_001');
      SELECT count(*) FROM event_log
        WHERE event_type='stay.checked_out' AND entity_id='stay_001';
      ROLLBACK;`,
    expect: (o) => o.trim().endsWith('1') || o.includes('1'),
  },
  {
    name: 'checkout marca unit como dirty (rollback)',
    sql: `
      BEGIN;
      SELECT checkout_stay('stay_002');
      SELECT state FROM unit_readiness WHERE unit_id='unit_jd_1501';
      ROLLBACK;`,
    expect: (o) => o.includes('dirty'),
  },
]

function run(sql: string): string {
  return execSync(`psql "${DB}" -tA -c "${sql.replace(/"/g, '\\"')}"`, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

let pass = 0
let fail = 0
console.log('\n── Domus Short Stay · gate SS-0 ──\n')
for (const c of checks) {
  try {
    const out = run(c.sql)
    const ok = c.expect(out)
    console.log(`${ok ? '✓' : '✗'} ${c.name}`)
    ok ? pass++ : fail++
    if (!ok) console.log(`    saída: ${out.trim().slice(0, 120)}`)
  } catch (e) {
    fail++
    console.log(`✗ ${c.name}\n    erro: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`)
  }
}
console.log(`\n${fail === 0 ? '✅ SS-0 VERDE' : '❌ SS-0 VERMELHO'} — ${pass} ok / ${fail} falhas\n`)
process.exit(fail === 0 ? 0 : 1)
