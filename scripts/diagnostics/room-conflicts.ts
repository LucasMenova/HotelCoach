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
  // Lista quartos com reserva ativa nos próximos 14 dias
  const r = await c.query(`
    SELECT ri.room_id, rm.number, ri.reservation_id, ri.check_in_date, ri.check_out_date, res.status
    FROM reservation_items ri
    JOIN rooms rm ON rm.id = ri.room_id
    JOIN reservations res ON res.id = ri.reservation_id
    WHERE ri.property_id = 'hc-demo-01' AND res.status NOT IN ('cancelled','no_show')
      AND ri.check_out_date > CURRENT_DATE - 7
      AND ri.check_in_date < CURRENT_DATE + 14
    ORDER BY ri.room_id, ri.check_in_date
  `)
  console.log(`Reservas com quarto alocado (próximos 14d ou recentes):`)
  r.rows.forEach((x: any) => console.log(`  ${x.room_id} #${x.number} · ${x.reservation_id} · ${x.status} · ${x.check_in_date.toISOString().slice(0,10)} → ${x.check_out_date.toISOString().slice(0,10)}`))

  // Quais s95 já existem
  const s95 = await c.query(`SELECT id FROM reservation_items WHERE id LIKE 's95-ri%'`)
  console.log(`\nReservation items s95 já criados: ${s95.rows.map((x: any) => x.id).join(', ')}`)
  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
