/**
 * Sprint 30 diagnostic — F&B reports.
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

const results: Array<{name: string; ok: boolean; detail?: string}> = []
function check(name: string, ok: boolean, detail?: string) {
  results.push({name, ok, detail})
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` · ${detail}` : ''}`)
}

async function main() {
  const { Client } = await import('pg')
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  await client.connect()

  console.log('🔍 Sprint 30 diagnostic — F&B reports\n')

  // 1. Coluna commission_pct
  const col = await client.query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM information_schema.columns
     WHERE table_name = 'profiles' AND column_name = 'commission_pct') AS exists`
  )
  check('profiles.commission_pct existe', col.rows[0]?.exists === true)

  // 2. Garçons com 5%
  const w = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM profiles
     WHERE staff_role IN ('waiter','bartender') AND commission_pct = 5.00`
  )
  check('garçons com 5% comissão default', w.rows[0]?.count === 3, `count=${w.rows[0]?.count}`)

  // 3. RPCs
  for (const name of ['fb_sales_report', 'fb_cmv_report', 'fb_server_performance', 'fb_payment_methods_report']) {
    const q = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(p.oid) AS args
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [name]
    )
    check(`RPC ${name}`, q.rows.length > 0)
  }

  // 4. Test autenticado
  await client.query('BEGIN')
  await client.query(`SET LOCAL ROLE authenticated`)
  await client.query(`SET LOCAL "request.jwt.claim.sub" = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'`)

  const sales = await client.query<{ r: any }>(`SELECT fb_sales_report('fb-out-lume', 30) AS r`)
  check('fb_sales_report ok',
    sales.rows[0]?.r?.ok === true && Array.isArray(sales.rows[0]?.r?.daily) && sales.rows[0].r.daily.length === 30,
    `daily_len=${sales.rows[0]?.r?.daily?.length} revenue=${sales.rows[0]?.r?.total_revenue}`)

  const cmv = await client.query<{ r: any }>(`SELECT fb_cmv_report('fb-out-lume', 30) AS r`)
  check('fb_cmv_report ok',
    cmv.rows[0]?.r?.ok === true && cmv.rows[0]?.r?.margin_pct !== undefined,
    `margin=${cmv.rows[0]?.r?.margin_pct}% rev=${cmv.rows[0]?.r?.revenue}`)

  const sv = await client.query<{ r: any }>(`SELECT fb_server_performance('fb-out-lume', 30) AS r`)
  check('fb_server_performance retorna lista',
    Array.isArray(sv.rows[0]?.r?.servers) && sv.rows[0].r.servers.length >= 2,
    `len=${sv.rows[0]?.r?.servers?.length}`)

  const py = await client.query<{ r: any }>(`SELECT fb_payment_methods_report('fb-out-lume', 30) AS r`)
  check('fb_payment_methods_report retorna métodos',
    Array.isArray(py.rows[0]?.r?.methods) && py.rows[0].r.methods.length > 0,
    `len=${py.rows[0]?.r?.methods?.length}`)

  await client.query('ROLLBACK')

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) console.log(`✅ Sprint 30 passou (${results.length} checks)`)
  else { console.log(`❌ Sprint 30 falhou — ${failed.length}/${results.length}`); process.exitCode = 1 }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
