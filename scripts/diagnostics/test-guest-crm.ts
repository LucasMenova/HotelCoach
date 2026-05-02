/**
 * Smoke test Sprint 16 RPCs como Lucas autenticado.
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

async function main() {
  const { Client } = await import('pg')
  const c = new Client({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } })
  await c.connect()

  const u = await c.query<{ auth_user_id: string }>(
    `SELECT pm.auth_user_id::text AS auth_user_id
     FROM profiles p JOIN property_memberships pm ON pm.auth_user_id = p.auth_user_id
     WHERE p.email = 'lucas@hotelcoach.dev' LIMIT 1`
  )
  const authUid = u.rows[0]?.auth_user_id
  const propertyId = 'hc-demo-01'
  console.log(`Lucas auth_user_id=${authUid}`)

  await c.query('BEGIN')
  await c.query(`SET LOCAL ROLE authenticated`)
  await c.query(`SET LOCAL "request.jwt.claim.sub" = '${authUid}'`)

  const seg = await c.query(`SELECT guest_crm_segments($1::text) AS r`, [propertyId])
  console.log('\nguest_crm_segments:', JSON.stringify(seg.rows[0].r, null, 2))

  const search = await c.query(`SELECT guest_crm_search($1::text, NULL, 'all') AS r`, [propertyId])
  const sr = search.rows[0].r as { ok: boolean; guests: unknown[]; count: number }
  console.log(`\nguest_crm_search all: count=${sr.count}`)
  if (sr.guests.length > 0) {
    const g = sr.guests[0] as Record<string, unknown>
    console.log(`  primeiro: ${g.full_name} segment=${g.segment} stays=${g.stays_count} ltv=${g.ltv} adr=${g.avg_adr}`)
    // Testa detail
    const det = await c.query(`SELECT guest_crm_detail($1::text, $2::text) AS r`, [propertyId, g.id])
    const d = det.rows[0].r as { stats: Record<string, unknown>; history: unknown[] }
    console.log(`\nguest_crm_detail ${g.full_name}:`)
    console.log(`  stats:`, JSON.stringify(d.stats))
    console.log(`  history len: ${d.history.length}`)
  }

  await c.query('ROLLBACK')
  await c.end()
}

main().catch(e => { console.error(e); process.exit(1) })
