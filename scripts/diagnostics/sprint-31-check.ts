/**
 * Sprint 31 diagnostic — MICE base (salas, eventos, propostas).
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
  console.log('🔍 Sprint 31 diagnostic — MICE base\n')

  // Tabelas
  for (const t of ['event_venues', 'events', 'event_venue_bookings', 'event_proposals']) {
    const q = await client.query<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1) AS exists`, [t]
    )
    check(`Tabela ${t}`, q.rows[0]?.exists === true)
  }
  // RLS
  for (const t of ['event_venues', 'events', 'event_venue_bookings', 'event_proposals']) {
    const q = await client.query<{ rls: boolean }>(
      `SELECT relrowsecurity AS rls FROM pg_class WHERE relname = $1`, [t]
    )
    check(`RLS ${t}`, q.rows[0]?.rls === true)
  }
  // Seed
  const venues = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM event_venues WHERE property_id = 'hc-demo-01'`
  )
  check('3 salões seedados', venues.rows[0]?.count === 3, `count=${venues.rows[0]?.count}`)

  const events = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM events WHERE property_id = 'hc-demo-01'`
  )
  check('4 eventos demo', events.rows[0]?.count === 4, `count=${events.rows[0]?.count}`)

  const proposals = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM event_proposals WHERE property_id = 'hc-demo-01'`
  )
  check('2 propostas demo', proposals.rows[0]?.count === 2, `count=${proposals.rows[0]?.count}`)

  // RPCs
  for (const r of ['mice_list_venues','mice_list_events','mice_create_event','mice_get_event',
                   'mice_venue_grid','mice_create_proposal','mice_send_proposal','mice_accept_proposal',
                   'mice_dashboard']) {
    const q = await client.query(
      `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [r]
    )
    check(`RPC ${r}`, q.rows.length > 0)
  }

  // Authenticated
  await client.query('BEGIN')
  await client.query(`SET LOCAL ROLE authenticated`)
  await client.query(`SET LOCAL "request.jwt.claim.sub" = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'`)

  const dash = await client.query<{ r: any }>(`SELECT mice_dashboard() AS r`)
  check('mice_dashboard ok',
    dash.rows[0]?.r?.ok === true && dash.rows[0]?.r?.active_events >= 3,
    `active=${dash.rows[0]?.r?.active_events} pipeline=${dash.rows[0]?.r?.pipeline_value}`)

  const grid = await client.query<{ r: any }>(
    `SELECT mice_venue_grid(CURRENT_DATE, CURRENT_DATE + 90) AS r`
  )
  check('mice_venue_grid retorna 3 salões',
    Array.isArray(grid.rows[0]?.r?.venues) && grid.rows[0].r.venues.length === 3)

  const list = await client.query<{ r: any }>(`SELECT mice_list_events(NULL, NULL, NULL) AS r`)
  check('mice_list_events retorna >= 4',
    Array.isArray(list.rows[0]?.r?.events) && list.rows[0].r.events.length >= 4,
    `len=${list.rows[0]?.r?.events?.length}`)

  // Criar evento + proposta
  const create = await client.query<{ r: any }>(
    `SELECT mice_create_event('Diag teste', 'corporate', CURRENT_DATE + 100, CURRENT_DATE + 100,
      20, 'Diag Org', NULL, NULL, NULL, NULL, NULL, NULL, NULL) AS r`
  )
  const evtId = create.rows[0]?.r?.event_id as string
  check('mice_create_event sem venue ok', !!evtId)

  if (evtId) {
    const prop = await client.query<{ r: any }>(
      `SELECT mice_create_proposal($1,
        '[{"kind":"venue_rental","description":"Sala","qty":1,"unit_price":1500,"total":1500},
          {"kind":"catering","description":"Coffee","qty":2,"unit_price":800,"total":1600}]'::jsonb,
        100, CURRENT_DATE + 30, NULL) AS r`,
      [evtId]
    )
    check('mice_create_proposal ok', prop.rows[0]?.r?.ok === true && prop.rows[0]?.r?.version === 1)

    const propId = prop.rows[0]?.r?.proposal_id as string
    if (propId) {
      const send = await client.query<{ r: any }>(`SELECT mice_send_proposal($1) AS r`, [propId])
      check('mice_send_proposal ok', send.rows[0]?.r?.ok === true)

      const acc = await client.query<{ r: any }>(`SELECT mice_accept_proposal($1) AS r`, [propId])
      check('mice_accept_proposal ok', acc.rows[0]?.r?.ok === true)

      const evtAfter = await client.query<{ status: string; ct: number }>(
        `SELECT status, contracted_total::numeric AS ct FROM events WHERE id = $1`, [evtId]
      )
      check('evento vira confirmed após aceite + contracted_total = 3000',
        evtAfter.rows[0]?.status === 'confirmed' && Number(evtAfter.rows[0]?.ct) === 3000,
        `status=${evtAfter.rows[0]?.status} ct=${evtAfter.rows[0]?.ct}`)
    }
  }

  // Conflito de venue
  const conf = await client.query<{ r: any }>(
    `SELECT mice_create_event('Conflito', 'corporate', CURRENT_DATE + 60, CURRENT_DATE + 60,
      10, 'X', NULL, NULL, NULL, NULL, 'evv-salao-jade', NULL, NULL) AS r`
  )
  check('mice_create_event detecta conflito venue',
    conf.rows[0]?.r?.error === 'venue_conflict')

  await client.query('ROLLBACK')

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) console.log(`✅ Sprint 31 passou (${results.length} checks)`)
  else { console.log(`❌ Sprint 31 falhou — ${failed.length}/${results.length}`); process.exitCode = 1 }
  await client.end()
}
main().catch(e => { console.error(e); process.exit(1) })
