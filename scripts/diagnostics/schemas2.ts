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
  for (const t of ['hotel_guests', 'reservation_items', 'folio_items', 'housekeeping_tasks']) {
    const cols = await c.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`, [t])
    console.log(`\n${t}:`)
    cols.rows.forEach((r: any) => console.log(`  ${r.column_name.padEnd(30)} ${r.data_type}`))
  }
  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
