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

  // Folios legacy com total_charges sem items reais (pre-folios de booking online)
  const legacy = await c.query(`
    SELECT f.id, f.reservation_id, f.total_charges, r.status AS res_status
    FROM folios f LEFT JOIN folio_items fi ON fi.folio_id = f.id
    JOIN reservations r ON r.id = f.reservation_id
    WHERE f.property_id = 'hc-demo-01' AND f.status = 'open'
    GROUP BY f.id, f.reservation_id, f.total_charges, r.status
    HAVING COUNT(fi.id) = 0
  `)
  console.log(`Folios sem items: ${legacy.rows.length}`)
  legacy.rows.forEach((r: any) => console.log(`  ${r.id} · res=${r.reservation_id} · ${r.res_status} · total=${r.total_charges}`))

  // Pra esses folios, normalizar: total_charges=0 (sem items lançados)
  const normal = await c.query(`
    UPDATE folios SET total_charges = 0, balance = -total_payments
    WHERE property_id = 'hc-demo-01' AND status = 'open'
      AND id IN (
        SELECT f.id FROM folios f LEFT JOIN folio_items fi ON fi.folio_id = f.id
        WHERE f.property_id = 'hc-demo-01' AND f.status = 'open'
        GROUP BY f.id HAVING COUNT(fi.id) = 0
      )
    RETURNING id
  `)
  console.log(`✓ Normalizados ${normal.rows.length} folios sem items (total_charges=0)`)

  // Validação final
  const finalCheck = await c.query(`
    SELECT COUNT(*)::int AS c FROM folios f
    LEFT JOIN folio_items fi ON fi.folio_id = f.id
    WHERE f.property_id = 'hc-demo-01' AND f.status = 'open'
    GROUP BY f.id, f.total_charges
    HAVING ABS(f.total_charges - COALESCE(SUM(fi.amount + fi.tax_amount) FILTER (WHERE fi.kind != 'payment' AND fi.kind != 'refund'), 0)) > 1
  `)
  console.log(`\nFolios divergentes pós-fix: ${finalCheck.rows.length}`)

  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
