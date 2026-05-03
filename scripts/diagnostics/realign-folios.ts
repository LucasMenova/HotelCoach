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
  const r = await c.query(`
    UPDATE folios f SET
      total_charges = COALESCE((
        SELECT SUM(fi.amount) FROM folio_items fi
        WHERE fi.folio_id = f.id AND fi.kind != 'payment' AND fi.kind != 'refund'
      ), 0),
      balance = COALESCE((
        SELECT SUM(fi.amount) FROM folio_items fi
        WHERE fi.folio_id = f.id AND fi.kind != 'payment' AND fi.kind != 'refund'
      ), 0) - total_payments
    WHERE f.property_id = 'hc-demo-01' AND f.status = 'open'
    RETURNING id
  `)
  console.log(`✓ ${r.rows.length} folios realignados (total_charges = SUM(amount), sem tax)`)
  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
