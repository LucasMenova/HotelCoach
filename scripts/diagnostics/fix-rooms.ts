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

  // Identifica quartos órfãos (status occupied sem reserva in-house)
  const orphans = await c.query(`
    SELECT r.id, r.number, r.status, r.housekeeping_status
    FROM rooms r
    WHERE r.property_id = 'hc-demo-01' AND r.status = 'occupied'
      AND r.id NOT IN (
        SELECT DISTINCT ri.room_id FROM reservations res
        JOIN reservation_items ri ON ri.reservation_id = res.id
        WHERE res.property_id = 'hc-demo-01' AND res.status = 'checked_in'
          AND ri.check_in_date <= CURRENT_DATE AND ri.check_out_date > CURRENT_DATE
          AND ri.room_id IS NOT NULL
      )
  `)
  console.log('Quartos órfãos (occupied sem reserva ativa):')
  orphans.rows.forEach((r: any) => console.log(`  ${r.id} #${r.number} · status=${r.status} · hk=${r.housekeeping_status}`))

  if (orphans.rows.length > 0) {
    const ids = orphans.rows.map((r: any) => r.id)
    const fix = await c.query(
      `UPDATE rooms SET status = 'available', housekeeping_status = 'dirty'
       WHERE id = ANY($1::text[]) RETURNING id, number`,
      [ids]
    )
    console.log(`\n✓ ${fix.rows.length} quartos corrigidos:`, fix.rows.map((r: any) => `#${r.number}`).join(', '))
  } else {
    console.log('\nNada pra corrigir.')
  }
  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
