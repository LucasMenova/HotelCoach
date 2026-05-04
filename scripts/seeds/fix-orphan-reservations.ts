/**
 * Fix: 3 reservas (s95-*) sem primary_guest_id. UI quebra com NPE
 * em pages que dependem de `reservation.primary_guest`.
 *
 * Atribui um guest existente pra cada uma. Idempotente.
 */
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

  // Pega guests disponíveis de hc-demo-01
  const guests = await c.query(`
    SELECT id, full_name FROM hotel_guests
     WHERE property_id='hc-demo-01'
     ORDER BY created_at DESC LIMIT 10
  `)
  if (guests.rows.length === 0) {
    console.log('Sem guests pra atribuir')
    process.exit(1)
  }

  // Reservas órfãs
  const orphans = await c.query(`
    SELECT id, channel FROM reservations
     WHERE property_id='hc-demo-01' AND primary_guest_id IS NULL
  `)

  console.log(`${orphans.rows.length} órfãs · ${guests.rows.length} guests disponíveis`)

  let fixed = 0
  for (let i = 0; i < orphans.rows.length; i++) {
    const orphan = orphans.rows[i]
    const guest = guests.rows[i % guests.rows.length]
    await c.query(`
      UPDATE reservations SET primary_guest_id=$1, updated_at=now()
       WHERE id=$2
    `, [guest.id, orphan.id])
    console.log(`  ✓ ${orphan.id} → ${guest.full_name} (${guest.id})`)
    fixed++
  }

  console.log(`\n✓ ${fixed} reservas órfãs corrigidas`)
  process.exit(0)
})().catch(e => { console.error(e.message); process.exit(1) })
