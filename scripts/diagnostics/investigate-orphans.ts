/**
 * Investiga 3 reservas sem primary_guest_id (achado em N1).
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch {}
;(async () => {
  const { Client } = await import('pg')
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()
  const r = await c.query(`
    SELECT id, status, channel, check_in_date, check_out_date, total_amount,
           confirmation_code, created_at
      FROM reservations
     WHERE property_id='hc-demo-01' AND primary_guest_id IS NULL
     ORDER BY created_at DESC
  `)
  console.log(`${r.rows.length} reservas órfãs:`)
  for (const row of r.rows) {
    console.log(JSON.stringify(row))
  }
  process.exit(0)
})().catch(e => { console.error(e.message); process.exit(1) })
