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

async function main() {
  const { Client } = await import('pg')
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()

  console.log('🔬 INVESTIGAÇÃO\n')

  // ISSUE 1: folio.total_charges divergente
  console.log('━━━ ISSUE 1: folios com total_charges divergente ━━━')
  const div = await c.query(`
    SELECT f.id, f.reservation_id, f.total_charges::numeric AS tc,
           COALESCE(SUM(fi.amount) FILTER (WHERE fi.kind != 'payment' AND fi.kind != 'refund'), 0)::numeric AS sum_items,
           ABS(f.total_charges - COALESCE(SUM(fi.amount) FILTER (WHERE fi.kind != 'payment' AND fi.kind != 'refund'), 0))::numeric AS diff
    FROM folios f LEFT JOIN folio_items fi ON fi.folio_id = f.id
    WHERE f.property_id = 'hc-demo-01' AND f.status = 'open'
    GROUP BY f.id, f.reservation_id, f.total_charges
    HAVING ABS(f.total_charges - COALESCE(SUM(fi.amount) FILTER (WHERE fi.kind != 'payment' AND fi.kind != 'refund'), 0)) > 1
    ORDER BY diff DESC LIMIT 10
  `)
  div.rows.forEach((r: any) =>
    console.log(`  ${r.id} (res ${r.reservation_id}) · total_charges=${r.tc} · sum=${r.sum_items} · diff=${r.diff}`))

  // ISSUE 2: arrivals=5 (esperado 3)
  console.log('\n━━━ ISSUE 2: chegadas hoje (esperado 3, manager retorna 5) ━━━')
  const arrivals = await c.query(`
    SELECT id, confirmation_code, status, check_in_date, primary_guest_id
    FROM reservations
    WHERE property_id = 'hc-demo-01'
      AND status IN ('confirmed','checked_in','tentative')
      AND check_in_date = CURRENT_DATE
    ORDER BY id
  `)
  arrivals.rows.forEach((r: any) =>
    console.log(`  ${r.confirmation_code} · ${r.status} · ${r.check_in_date.toISOString().slice(0,10)}`))
  console.log(`Total: ${arrivals.rows.length}`)

  // ISSUE 3: forecast_occupancy estrutura
  console.log('\n━━━ ISSUE 3: forecast_occupancy estrutura ━━━')
  await c.query('BEGIN')
  await c.query(`SET LOCAL ROLE authenticated`)
  await c.query(`SET LOCAL "request.jwt.claim.sub" = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'`)
  const fc = await c.query(`SELECT forecast_occupancy('hc-demo-01', 14) AS r`)
  console.log(`forecast_occupancy keys: ${Object.keys(fc.rows[0]?.r || {}).join(', ')}`)
  console.log(`first 200 chars: ${JSON.stringify(fc.rows[0]?.r).slice(0, 200)}`)

  // ISSUE 4: occupancy_pct = 127% - deve estar < 100
  console.log('\n━━━ ISSUE 4: occupancy 127% (BUG cálculo) ━━━')
  const occ = await c.query(`
    SELECT
      (SELECT COUNT(*)::int FROM rooms WHERE property_id = 'hc-demo-01' AND active = true) AS total_rooms,
      (SELECT COUNT(DISTINCT ri.room_id)::int FROM reservations r
       JOIN reservation_items ri ON ri.reservation_id = r.id
       WHERE r.property_id = 'hc-demo-01' AND r.status = 'checked_in'
         AND ri.check_in_date <= CURRENT_DATE AND ri.check_out_date > CURRENT_DATE
         AND ri.room_id IS NOT NULL) AS occupied_distinct,
      (SELECT COUNT(*)::int FROM reservation_items ri
       JOIN reservations r ON r.id = ri.reservation_id
       WHERE r.property_id = 'hc-demo-01' AND r.status = 'checked_in'
         AND ri.check_in_date <= CURRENT_DATE AND ri.check_out_date > CURRENT_DATE) AS items_in_house
  `)
  console.log(JSON.stringify(occ.rows[0]))
  await c.query('ROLLBACK')

  // ISSUE 5: timeline_day total_events=0
  console.log('\n━━━ ISSUE 5: timeline_day estrutura ━━━')
  await c.query('BEGIN')
  await c.query(`SET LOCAL ROLE authenticated`)
  await c.query(`SET LOCAL "request.jwt.claim.sub" = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'`)
  const tl = await c.query(`SELECT timeline_day('hc-demo-01', CURRENT_DATE) AS r`)
  console.log(`timeline_day keys: ${Object.keys(tl.rows[0]?.r || {}).join(', ')}`)
  console.log(`first 300 chars: ${JSON.stringify(tl.rows[0]?.r).slice(0, 300)}`)
  await c.query('ROLLBACK')

  // ISSUE 6: report_dre revenue
  console.log('\n━━━ ISSUE 6: report_dre estrutura ━━━')
  await c.query('BEGIN')
  await c.query(`SET LOCAL ROLE authenticated`)
  await c.query(`SET LOCAL "request.jwt.claim.sub" = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'`)
  const dre = await c.query(`SELECT report_dre('hc-demo-01', CURRENT_DATE - 30, CURRENT_DATE) AS r`)
  console.log(`report_dre keys: ${Object.keys(dre.rows[0]?.r || {}).join(', ')}`)
  await c.query('ROLLBACK')

  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
