/**
 * Corrige inconsistências de dados encontradas no cross-data-check.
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
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()

  console.log('🔧 CORREÇÕES\n')

  // ──────────────────────────────────────────────────────────────────
  // FIX 1: Recompõe folio_items das diárias pros folios s95-f-*
  // ──────────────────────────────────────────────────────────────────
  console.log('━━━ FIX 1: folio_items das diárias (1 por noite) ━━━')

  // Apaga os items room antigos dos s95
  const del = await c.query(`
    DELETE FROM folio_items
    WHERE id LIKE 's95-fi-%' AND kind = 'room'
    RETURNING id
  `)
  console.log(`  Removidos ${del.rows.length} items antigos`)

  // Recria 1 item por noite pra cada folio s95-f-*
  const folios = await c.query<{ id: string; res: string; nights: number; rate: number; tax: number; check_in: Date }>(
    `SELECT f.id, f.reservation_id AS res, r.nights,
            (r.subtotal_amount::numeric / NULLIF(r.nights, 0)) AS rate,
            (r.tax_amount::numeric / NULLIF(r.nights, 0)) AS tax,
            r.check_in_date AS check_in
     FROM folios f JOIN reservations r ON r.id = f.reservation_id
     WHERE f.id LIKE 's95-f-%'`
  )

  let inserted = 0
  for (const f of folios.rows) {
    for (let i = 1; i <= f.nights; i++) {
      const day = new Date(f.check_in); day.setDate(day.getDate() + i - 1)
      const id = `s95-fi-${f.id.replace('s95-f-', '')}-room-${i}`
      const desc = `Diária ${i}/${f.nights}`
      await c.query(
        `INSERT INTO folio_items (id, folio_id, property_id, kind, posted_at, description,
                                  quantity, unit_price, amount, tax_amount)
         VALUES ($1, $2, 'hc-demo-01', 'room', $3, $4, 1, $5, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [id, f.id, day, desc, f.rate, f.tax]
      )
      inserted++
    }
  }
  console.log(`  Inseridos ${inserted} items room (1 por noite)`)

  // Recompoe total_charges nos folios s95 baseado em sum(items)
  const upd = await c.query(`
    UPDATE folios f
    SET total_charges = COALESCE((
      SELECT SUM(amount + tax_amount) FROM folio_items
      WHERE folio_id = f.id AND kind != 'payment' AND kind != 'refund'
    ), 0),
    balance = COALESCE((
      SELECT SUM(amount + tax_amount) FROM folio_items
      WHERE folio_id = f.id AND kind != 'payment' AND kind != 'refund'
    ), 0) - total_payments
    WHERE id LIKE 's95-f-%'
    RETURNING id
  `)
  console.log(`  Atualizado total_charges em ${upd.rows.length} folios s95`)

  // ──────────────────────────────────────────────────────────────────
  // FIX 2: Limpa overbooking — reservation_items duplicados pra mesmo quarto
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ FIX 2: overbooking 127% (reservation_items duplicados) ━━━')

  // Identifica items duplicados pro mesmo quarto+período
  const dups = await c.query(`
    SELECT
      ri.room_id,
      COUNT(*) AS dup_count,
      array_agg(ri.id ORDER BY r.created_at DESC) AS items,
      array_agg(ri.reservation_id ORDER BY r.created_at DESC) AS reses
    FROM reservation_items ri
    JOIN reservations r ON r.id = ri.reservation_id
    WHERE ri.property_id = 'hc-demo-01'
      AND ri.room_id IS NOT NULL
      AND r.status NOT IN ('cancelled', 'no_show', 'checked_out')
      AND ri.check_in_date <= CURRENT_DATE AND ri.check_out_date > CURRENT_DATE
    GROUP BY ri.room_id
    HAVING COUNT(*) > 1
  `)

  if (dups.rows.length > 0) {
    console.log(`  Encontrados ${dups.rows.length} quartos com overbooking:`)
    for (const d of dups.rows) {
      console.log(`    ${d.room_id}: ${d.dup_count} items · reses=${d.reses.join(',')}`)
      // Mantém o mais novo (rn=1), marca os outros como checked_out se forem legacy
      const keepRes = d.reses[0]
      const dropReses = d.reses.slice(1)
      const old = await c.query(
        `UPDATE reservations SET status = 'checked_out',
                                 checked_out_at = COALESCE(checked_out_at, now())
         WHERE id = ANY($1::text[]) AND status = 'checked_in'
         RETURNING id`,
        [dropReses]
      )
      console.log(`      mantém ${keepRes} · força checkout em ${old.rows.length} legacy: ${old.rows.map((r: any) => r.id).join(',')}`)
    }
  } else {
    console.log(`  ✓ Sem overbooking detectado`)
  }

  // ──────────────────────────────────────────────────────────────────
  // VALIDAÇÃO
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ VALIDAÇÃO PÓS-FIX ━━━')

  const stillBad = await c.query(`
    SELECT COUNT(*)::int AS c FROM folios f
    LEFT JOIN folio_items fi ON fi.folio_id = f.id
    WHERE f.property_id = 'hc-demo-01' AND f.status = 'open'
    GROUP BY f.id, f.total_charges
    HAVING ABS(f.total_charges - COALESCE(SUM(fi.amount + fi.tax_amount) FILTER (WHERE fi.kind != 'payment' AND fi.kind != 'refund'), 0)) > 1
  `)
  console.log(`  folios divergentes pós-fix: ${stillBad.rows.length}`)

  const occCheck = await c.query(`
    SELECT COUNT(DISTINCT ri.room_id)::int AS distinct_rooms,
           COUNT(*)::int AS total_items
    FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
    WHERE ri.property_id = 'hc-demo-01' AND r.status = 'checked_in'
      AND ri.check_in_date <= CURRENT_DATE AND ri.check_out_date > CURRENT_DATE
      AND ri.room_id IS NOT NULL
  `)
  console.log(`  in-house: ${occCheck.rows[0].distinct_rooms} quartos distintos · ${occCheck.rows[0].total_items} items (deve bater)`)

  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
