/**
 * Sprint 25 diagnostic — Reports avançados (DRE / P&L / breakdowns).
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

  console.log('🔍 Sprint 25 diagnostic — DRE / P&L\n')

  const rpcs = [
    { name: 'report_dre',                args: 'p_property_id text, p_start_date date, p_end_date date' },
    { name: 'report_pl_monthly',         args: 'p_property_id text, p_year integer' },
    { name: 'report_revenue_breakdown',  args: 'p_property_id text, p_start_date date, p_end_date date' },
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

    // DRE período amplo (3 meses)
    const dre = await client.query<{ r: { ok: boolean; revenue: { total: number; by_source: unknown[] }; costs: { opex_total: number; by_category: unknown[] }; gross_profit: number; margin_pct: number } }>(
      `SELECT report_dre($1::text, '2026-03-01'::date, '2026-05-31'::date) AS r`, [propertyId]
    )
    const d = dre.rows[0]?.r
    check('report_dre shape',
      !!d?.ok && typeof d.revenue.total === 'number' && Array.isArray(d.revenue.by_source) && Array.isArray(d.costs.by_category),
      d?.ok ? `revenue=${d.revenue.total} opex=${d.costs.opex_total} margin=${d.margin_pct}%` : 'erro')

    check('DRE: Receita = Lucro + OPEX (matemática bate)',
      d ? Math.abs(Number(d.revenue.total) - (Number(d.gross_profit) + Number(d.costs.opex_total))) < 0.01 : false,
      `R=${d?.revenue.total} L+C=${(Number(d?.gross_profit) + Number(d?.costs.opex_total)).toFixed(2)}`)

    check('DRE: by_source >= 1', d ? d.revenue.by_source.length >= 1 : false,
      `sources=${d?.revenue.by_source.length}`)

    check('DRE: by_category com top custos', d ? d.costs.by_category.length >= 3 : false,
      `cats=${d?.costs.by_category.length}`)

    // P&L 12 meses
    const pl = await client.query<{ r: { ok: boolean; year: number; months: Array<{ month: number; revenue: number }> } }>(
      `SELECT report_pl_monthly($1::text, 2026) AS r`, [propertyId]
    )
    const p = pl.rows[0]?.r
    check('report_pl_monthly retorna 12 meses',
      !!p?.ok && p.months.length === 12, `count=${p?.months?.length}`)

    // Breakdown
    const bd = await client.query<{ r: { ok: boolean; total_revenue: number; by_segment: unknown[]; by_dow: unknown[] } }>(
      `SELECT report_revenue_breakdown($1::text, '2026-04-01'::date, '2026-05-31'::date) AS r`, [propertyId]
    )
    const b = bd.rows[0]?.r
    check('report_revenue_breakdown shape',
      !!b?.ok && Array.isArray(b.by_segment) && Array.isArray(b.by_dow),
      b?.ok ? `total=${b.total_revenue} segments=${b.by_segment.length} dow=${b.by_dow.length}` : 'erro')

    check('breakdown: by_dow tem 7 dias', b ? b.by_dow.length === 7 : false,
      `count=${b?.by_dow.length}`)

    await client.query('ROLLBACK')
  }

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 25 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 25 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
