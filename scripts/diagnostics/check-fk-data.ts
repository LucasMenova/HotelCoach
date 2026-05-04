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
  for (const [tbl, col] of [
    ['reservation_pre_checkin_data', 'approved_by'],
    ['reservation_pre_checkin_data', 'created_by'],
    ['reservation_checkin_tokens', 'created_by'],
    ['reservation_communications', 'created_by'],
    ['promo_code_uses', 'applied_by'],
    ['rate_suggestion_log', 'decided_by'],
  ] as const) {
    try {
      const r = await c.query(`SELECT COUNT(*)::int AS n, COUNT(${col})::int AS filled,
        COUNT(CASE WHEN ${col} LIKE 'prof_%' THEN 1 END)::int AS as_prof,
        COUNT(CASE WHEN ${col} ~ '^[0-9a-f]{8}-' THEN 1 END)::int AS as_uuid
        FROM ${tbl}`)
      console.log(`${tbl}.${col}: total=${r.rows[0].n} filled=${r.rows[0].filled} prof=${r.rows[0].as_prof} uuid=${r.rows[0].as_uuid}`)
    } catch (e: any) {
      console.log(`${tbl}.${col}: ERR ${e.message.substring(0, 60)}`)
    }
  }
  process.exit(0)
})().catch(e => { console.error(e.message); process.exit(1) })
