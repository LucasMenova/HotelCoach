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

  const rooms = await c.query(`SELECT r.id, r.number, r.room_type_id, rt.name, rt.default_price FROM rooms r JOIN room_types rt ON rt.id = r.room_type_id WHERE r.property_id = 'hc-demo-01' AND r.active = true ORDER BY r.number`)
  console.log(`QUARTOS (${rooms.rows.length}):`)
  rooms.rows.forEach((r: any) => console.log(`  ${r.id.padEnd(20)} #${r.number} · ${r.name} · R$ ${r.default_price}`))

  const guests = await c.query(`SELECT id, full_name FROM hotel_guests WHERE property_id = 'hc-demo-01' ORDER BY full_name LIMIT 30`)
  console.log(`\nHÓSPEDES (${guests.rows.length} primeiros):`)
  guests.rows.forEach((g: any) => console.log(`  ${g.id.padEnd(20)} ${g.full_name}`))

  const ratePlans = await c.query(`SELECT id, name FROM rate_plans WHERE property_id = 'hc-demo-01' AND active = true`)
  console.log(`\nRATE PLANS (${ratePlans.rows.length}):`)
  ratePlans.rows.forEach((r: any) => console.log(`  ${r.id} · ${r.name}`))

  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
