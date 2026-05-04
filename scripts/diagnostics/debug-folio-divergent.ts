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
    SELECT f.id,
           f.total_charges,
           f.total_payments,
           f.balance,
           f.status,
           COALESCE(SUM(fi.amount), 0)::numeric AS sum_items_all,
           COALESCE(SUM(CASE WHEN fi.kind <> 'tax' THEN fi.amount ELSE 0 END), 0)::numeric AS sum_items_no_tax,
           COALESCE(SUM(CASE WHEN fi.kind = 'tax' THEN fi.amount ELSE 0 END), 0)::numeric AS sum_taxes,
           COUNT(fi.id) AS n_items
      FROM folios f
      LEFT JOIN folio_items fi ON fi.folio_id = f.id
     WHERE f.property_id='hc-demo-01'
     GROUP BY f.id, f.total_charges, f.total_payments, f.balance, f.status
    HAVING ABS(f.total_charges - COALESCE(SUM(fi.amount), 0)) > 0.01
  `)
  console.log(`${r.rows.length} folios divergentes:\n`)
  for (const row of r.rows) {
    console.log(`  ${row.id} [${row.status}] · ${row.n_items} items`)
    console.log(`    total_charges = ${row.total_charges}`)
    console.log(`    sum_items_all = ${row.sum_items_all} (diff: ${(Number(row.total_charges) - Number(row.sum_items_all)).toFixed(2)})`)
    console.log(`    sum_items_no_tax = ${row.sum_items_no_tax}`)
    console.log(`    sum_taxes = ${row.sum_taxes}`)
    console.log(`    total_payments = ${row.total_payments}`)
    console.log(`    balance = ${row.balance}`)
    console.log('')
  }

  // Inspecionar items de 1 folio divergente
  if (r.rows.length > 0) {
    const folioId = r.rows[0].id
    console.log(`\nItems do folio ${folioId}:`)
    const items = await c.query(`SELECT id, kind, description, amount, posted_at FROM folio_items WHERE folio_id=$1 ORDER BY posted_at`, [folioId])
    for (const it of items.rows) {
      console.log(`  ${it.kind} | ${it.description?.substring(0, 40)} | ${it.amount}`)
    }
  }

  process.exit(0)
})().catch(e => { console.error(e.message); process.exit(1) })
