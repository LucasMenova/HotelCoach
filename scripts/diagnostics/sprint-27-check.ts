/**
 * Sprint 27 diagnostic — Multi-property roll-up.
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

  console.log('🔍 Sprint 27 diagnostic — Multi-property roll-up\n')

  // 1. 3 properties seedadas
  const props = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM properties WHERE id LIKE 'hc-demo-%'`
  )
  check('3 properties seedadas (hc-demo-01/02/03)',
    props.rows[0]?.count === 3, `count=${props.rows[0]?.count}`)

  // 2. Hotels records
  const hotels = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM hotels WHERE property_id LIKE 'hc-demo-%'`
  )
  check('3 hotels records', hotels.rows[0]?.count === 3,
    `count=${hotels.rows[0]?.count}`)

  // 3. Lucas membership nos 3
  const mb = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM property_memberships
     WHERE auth_user_id = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'
       AND property_id LIKE 'hc-demo-%'`
  )
  check('Lucas com 3 memberships', mb.rows[0]?.count === 3,
    `count=${mb.rows[0]?.count}`)

  // 4. Rooms
  const rooms = await client.query<{ pid: string; cnt: number }>(
    `SELECT property_id AS pid, COUNT(*)::int AS cnt FROM rooms
     WHERE property_id LIKE 'hc-demo-%' AND active = true
     GROUP BY property_id ORDER BY pid`
  )
  check('rooms per property',
    rooms.rows.length === 3 &&
    rooms.rows.every(r => r.cnt > 0),
    rooms.rows.map(r => `${r.pid}: ${r.cnt}`).join(', '))

  // 5. Reservations seed nos 2 novos
  const res2 = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM reservations WHERE property_id = 'hc-demo-02' AND status = 'checked_out'`
  )
  const res3 = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM reservations WHERE property_id = 'hc-demo-03' AND status = 'checked_out'`
  )
  check('hc-demo-02 com >= 25 reservations', (res2.rows[0]?.count ?? 0) >= 25, `count=${res2.rows[0]?.count}`)
  check('hc-demo-03 com >= 40 reservations', (res3.rows[0]?.count ?? 0) >= 40, `count=${res3.rows[0]?.count}`)

  // 6. RPCs
  for (const name of ['network_dashboard', 'network_compare']) {
    const q = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(p.oid) AS args
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [name]
    )
    check(`RPC ${name}`, q.rows.length > 0)
  }

  // 7. Test RPCs autenticado
  const u = await client.query<{ auth_user_id: string }>(
    `SELECT pm.auth_user_id::text AS auth_user_id
     FROM profiles p JOIN property_memberships pm ON pm.auth_user_id = p.auth_user_id
     WHERE p.email = 'lucas@hotelcoach.dev' LIMIT 1`
  )
  const authUid = u.rows[0]?.auth_user_id

  if (authUid) {
    await client.query('BEGIN')
    await client.query(`SET LOCAL ROLE authenticated`)
    await client.query(`SET LOCAL "request.jwt.claim.sub" = '${authUid}'`)

    const dash = await client.query<{ r: { ok: boolean; total_properties: number; total_rooms: number; revenue_30d: number } }>(
      `SELECT network_dashboard() AS r`
    )
    const d = dash.rows[0]?.r
    check('network_dashboard agrega 3 propriedades',
      !!d?.ok && d.total_properties === 3,
      `total=${d?.total_properties} rooms=${d?.total_rooms} rev30d=${d?.revenue_30d}`)

    const cmp = await client.query<{ r: { properties: Array<{ id: string; revenue_30d: number; occupancy_pct: number }> } }>(
      `SELECT network_compare() AS r`
    )
    const c2 = cmp.rows[0]?.r
    check('network_compare retorna 3 hoteis ordenados por revenue',
      c2?.properties?.length === 3 &&
      Number(c2.properties[0].revenue_30d) >= Number(c2.properties[1].revenue_30d),
      `count=${c2?.properties?.length}`)

    await client.query('ROLLBACK')
  }

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 27 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 27 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
