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

  const div = await c.query(`
    SELECT f.id,
           f.total_charges::numeric AS tc,
           COALESCE(SUM(fi.amount + fi.tax_amount) FILTER (WHERE fi.kind != 'payment' AND fi.kind != 'refund'), 0)::numeric AS sum_items,
           COUNT(fi.id)::int AS n_items
    FROM folios f LEFT JOIN folio_items fi ON fi.folio_id = f.id
    WHERE f.property_id = 'hc-demo-01' AND f.status = 'open'
    GROUP BY f.id, f.total_charges
    HAVING ABS(f.total_charges - COALESCE(SUM(fi.amount + fi.tax_amount) FILTER (WHERE fi.kind != 'payment' AND fi.kind != 'refund'), 0)) > 1
  `)
  console.log(`Folios divergentes: ${div.rows.length}`)
  div.rows.forEach((r: any) => console.log(`  ${r.id} · tc=${r.tc} · sum=${r.sum_items} · n=${r.n_items}`))

  // Detalha um caso s95
  if (div.rows.find((r: any) => r.id.startsWith('s95'))) {
    const s = div.rows.find((r: any) => r.id.startsWith('s95'))
    const items = await c.query(
      `SELECT id, kind, description, amount, tax_amount FROM folio_items WHERE folio_id = $1 ORDER BY posted_at`,
      [s.id]
    )
    console.log(`\nDetalhe ${s.id}:`)
    items.rows.forEach((it: any) => console.log(`  ${it.id} · ${it.kind} · ${it.description} · amount=${it.amount} · tax=${it.tax_amount}`))
  }

  // Re-sync usando UPDATE definitivo
  console.log('\n→ Re-sync total_charges = sum amount+tax (excluindo payments/refunds)')
  const fix = await c.query(`
    UPDATE folios f
    SET total_charges = COALESCE((
      SELECT SUM(fi.amount + fi.tax_amount)
      FROM folio_items fi
      WHERE fi.folio_id = f.id AND fi.kind != 'payment' AND fi.kind != 'refund'
    ), 0)
    WHERE f.property_id = 'hc-demo-01' AND f.status = 'open'
    RETURNING id
  `)
  console.log(`✓ Atualizados ${fix.rows.length} folios`)

  // Recompute balance
  const fix2 = await c.query(`
    UPDATE folios f
    SET balance = total_charges - total_payments
    WHERE f.property_id = 'hc-demo-01' AND f.status = 'open'
    RETURNING id
  `)
  console.log(`✓ Balance recomputado em ${fix2.rows.length} folios`)

  // Re-test
  const final = await c.query(`
    SELECT COUNT(*)::int AS c FROM folios f
    LEFT JOIN folio_items fi ON fi.folio_id = f.id
    WHERE f.property_id = 'hc-demo-01' AND f.status = 'open'
    GROUP BY f.id, f.total_charges
    HAVING ABS(f.total_charges - COALESCE(SUM(fi.amount + fi.tax_amount) FILTER (WHERE fi.kind != 'payment' AND fi.kind != 'refund'), 0)) > 1
  `)
  console.log(`\nDivergentes pós-fix: ${final.rows.length}`)

  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
