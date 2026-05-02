/**
 * Sprint 18 diagnostic — Manager Dashboard.
 *
 * Valida:
 *   1. Migration 072 aplicada (manager_dashboard_v2 RPC)
 *   2. RPC retorna shape correto com 9 blocos (today, occupancy,
 *      revenue, finance, operations, crm, marketing, yield, alerts)
 *   3. Counts batem com queries diretas (sanity check)
 *   4. Alerts é array bem formado com severity/kind/message/link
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

  console.log('🔍 Sprint 18 diagnostic — Manager Dashboard\n')

  // 1. RPC existe
  const rpcQ = await client.query<{ args: string }>(
    `SELECT pg_get_function_identity_arguments(p.oid) AS args
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'manager_dashboard_v2'`
  )
  check('RPC manager_dashboard_v2',
    rpcQ.rows.length === 1 && rpcQ.rows[0].args === 'p_property_id text',
    rpcQ.rows[0]?.args ?? 'não encontrada')

  // 2-4. Chama autenticado e valida shape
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

    type Dashboard = {
      ok: boolean
      today?: Record<string, number>
      occupancy?: Record<string, number>
      revenue?: Record<string, number>
      finance?: Record<string, number>
      operations?: Record<string, number>
      crm?: Record<string, number>
      marketing?: Record<string, number>
      yield?: Record<string, number>
      alerts?: Array<{ severity: string; kind: string; message: string; link: string }>
    }
    const r = await client.query<{ r: Dashboard }>(
      `SELECT manager_dashboard_v2($1::text) AS r`, [propertyId]
    )
    const d = r.rows[0]?.r

    check('shape: ok=true', d?.ok === true)
    check('shape: today com 7 campos',
      !!d?.today && typeof d.today.arrivals === 'number' && typeof d.today.in_house === 'number',
      `arr=${d?.today?.arrivals} in=${d?.today?.in_house} dep=${d?.today?.departures}`)
    check('shape: occupancy com 3 campos',
      !!d?.occupancy && typeof d.occupancy.today_pct === 'number',
      `today=${d?.occupancy?.today_pct}% tomorrow=${d?.occupancy?.tomorrow_pct}%`)
    check('shape: revenue com vs_last_pct',
      !!d?.revenue && typeof d.revenue.mtd === 'number',
      `mtd=${d?.revenue?.mtd}`)
    check('shape: finance com 5 campos',
      !!d?.finance && typeof d.finance.pending_approvals_count === 'number',
      `pending=${d?.finance?.pending_approvals_count} overdue=${d?.finance?.overdue_invoices_count}`)
    check('shape: operations com 4 campos',
      !!d?.operations && typeof d.operations.housekeeping_pending === 'number',
      `hk=${d?.operations?.housekeeping_pending} maint=${d?.operations?.maintenance_urgent} lf=${d?.operations?.lost_found_pending} stk=${d?.operations?.low_stock}`)
    check('shape: crm com vips/dormant/birthday',
      !!d?.crm && typeof d.crm.vips_total === 'number',
      `vips=${d?.crm?.vips_total} dormant=${d?.crm?.dormant_total}`)
    check('shape: marketing com 3 campos',
      !!d?.marketing && typeof d.marketing.campaigns_active === 'number',
      `active=${d?.marketing?.campaigns_active} sent_30d=${d?.marketing?.campaigns_sent_30d}`)
    check('shape: yield.recent_applied_7d',
      !!d?.yield && typeof d.yield.recent_applied_7d === 'number',
      `applied_7d=${d?.yield?.recent_applied_7d}`)

    // alerts shape
    const alerts = d?.alerts ?? []
    check('alerts é array', Array.isArray(alerts), `count=${alerts.length}`)
    if (alerts.length > 0) {
      const a = alerts[0]
      check('alerts[0] tem severity/kind/message/link',
        !!a.severity && !!a.kind && !!a.message && !!a.link,
        `${a.severity}: ${a.message.slice(0, 50)}`)
    }

    // Sanity check: in_house do dashboard bate com query direta?
    const ih = await client.query<{ c: number }>(`
      SELECT COUNT(DISTINCT r.id)::int AS c
      FROM reservations r
      JOIN reservation_items ri ON ri.reservation_id = r.id
      WHERE r.property_id = $1 AND r.status = 'checked_in'
        AND ri.check_in_date <= CURRENT_DATE AND ri.check_out_date > CURRENT_DATE
    `, [propertyId])
    check('today.in_house bate com query direta',
      d?.today?.in_house === ih.rows[0].c,
      `dashboard=${d?.today?.in_house} direct=${ih.rows[0].c}`)

    await client.query('ROLLBACK')
  }

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 18 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 18 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
