/**
 * Sprint 26 diagnostic — Forecast & Budget anual.
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'

try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (!m) continue
    if (!process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch {}

const CONN = process.env.DATABASE_URL
if (!CONN) { console.error('DATABASE_URL missing'); process.exit(1) }

type CheckResult = { name: string; ok: boolean; detail?: string }
const results: CheckResult[] = []
function check(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, detail })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` · ${detail}` : ''}`)
}

async function main() {
  const { Client } = await import('pg')
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  await client.connect()

  console.log('🔍 Sprint 26 diagnostic — Forecast & Budget\n')

  const rpcs = [
    { name: 'forecast_occupancy',   args: 'p_property_id text, p_days_ahead integer' },
    { name: 'forecast_revenue',     args: 'p_property_id text, p_days_ahead integer' },
    { name: 'budget_vs_actual',     args: 'p_property_id text, p_year integer' },
    { name: 'budget_year_summary',  args: 'p_property_id text, p_year integer' },
  ]
  for (const r of rpcs) {
    const q = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(p.oid) AS args
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [r.name]
    )
    const found = q.rows.length > 0
    const argsMatch = found && q.rows.some(row => row.args === r.args)
    check(`RPC ${r.name}`, found && argsMatch, found ? '' : 'não encontrada')
  }

  const u = await client.query<{ auth_user_id: string }>(
    `SELECT pm.auth_user_id::text AS auth_user_id
     FROM profiles p JOIN property_memberships pm ON pm.auth_user_id = p.auth_user_id
     WHERE p.email = 'lucas@hotelcoach.dev' LIMIT 1`
  )
  const authUid = u.rows[0]?.auth_user_id
  const propertyId = 'hc-demo-01'

  if (authUid) {
    await client.query('BEGIN')
    await client.query(`SET LOCAL ROLE authenticated`)
    await client.query(`SET LOCAL "request.jwt.claim.sub" = '${authUid}'`)

    // forecast_occupancy
    const occ = await client.query<{ r: { ok: boolean; total_rooms: number; days: Array<{ forecast_pct: number; on_books_pct: number; pickup_proj_pct: number; yoy_pct: number }> } }>(
      `SELECT forecast_occupancy($1::text, 90) AS r`, [propertyId]
    )
    const o = occ.rows[0]?.r
    check('forecast_occupancy 90 dias', !!o?.ok && o.days.length === 90,
      `count=${o?.days.length} rooms=${o?.total_rooms}`)

    // Validação: forecast_pct deve ser <= 100 e >= 0
    const allValid = o ? o.days.every(d => d.forecast_pct >= 0 && d.forecast_pct <= 100) : false
    check('forecast_pct dentro de [0, 100]', allValid)

    // forecast_revenue
    const rev = await client.query<{ r: { ok: boolean; days: Array<{ revenue_obooks: number; revenue_total_proj: number }>; avg_rate: number } }>(
      `SELECT forecast_revenue($1::text, 30) AS r`, [propertyId]
    )
    const r = rev.rows[0]?.r
    check('forecast_revenue 30 dias', !!r?.ok && r.days.length === 30,
      `avg_rate=R$${r?.avg_rate}`)

    check('total_proj >= obooks (pickup nunca negativo)',
      r ? r.days.every(d => Number(d.revenue_total_proj) >= Number(d.revenue_obooks)) : false)

    // budget_vs_actual
    const bva = await client.query<{ r: { ok: boolean; cells: Array<{ category: string; month: number; status: string }> } }>(
      `SELECT budget_vs_actual($1::text, 2026) AS r`, [propertyId]
    )
    const b = bva.rows[0]?.r
    check('budget_vs_actual 96 cells (8 cats × 12 meses)',
      !!b?.ok && b.cells.length === 96, `count=${b?.cells.length}`)

    // budget_year_summary
    const bys = await client.query<{ r: { ok: boolean; total_budget: number; projection_status: string } }>(
      `SELECT budget_year_summary($1::text, 2026) AS r`, [propertyId]
    )
    const s = bys.rows[0]?.r
    check('budget_year_summary 2026', !!s?.ok && s.total_budget > 0,
      `budget=R$${s?.total_budget} status=${s?.projection_status}`)

    // Year sem budget
    const noBudget = await client.query<{ r: { ok: boolean; error: string } }>(
      `SELECT budget_year_summary($1::text, 2099) AS r`, [propertyId]
    )
    check('budget_year_summary sem budget retorna error',
      noBudget.rows[0]?.r?.ok === false &&
      noBudget.rows[0]?.r?.error === 'no_budget_for_year')

    await client.query('ROLLBACK')
  }

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 26 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 26 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
