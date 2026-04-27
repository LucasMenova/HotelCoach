/**
 * Diagnóstico: conta linhas das principais tabelas pra decidir
 * o que precisa ser populado pelos mock seeds.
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

;(async () => {
  const { Client } = await import('pg')
  const c = new Client({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } })
  await c.connect()
  try {
    const tables = [
      'properties', 'rooms', 'room_types', 'rate_plans', 'rates',
      'profiles', 'hotel_guests',
      'reservations', 'reservation_items', 'folios', 'folio_items',
      'channel_connections', 'channel_mappings', 'channel_sync_log',
      'fiscal_invoices', 'payments',
      'chat_threads', 'chat_messages', 'chat_participants',
    ]
    for (const t of tables) {
      try {
        const r = await c.query(`SELECT COUNT(*)::int AS n FROM ${t}`)
        console.log(`  ${t.padEnd(28)} ${r.rows[0].n}`)
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e)
        console.log(`  ${t.padEnd(28)} ERROR ${msg.slice(0, 40)}`)
      }
    }

    // Sample: reservations por canal e status
    const ch = await c.query(`
      SELECT channel, status, COUNT(*)::int AS n
      FROM reservations
      WHERE property_id = 'hc-demo-01'
      GROUP BY channel, status
      ORDER BY n DESC LIMIT 20
    `)
    console.log('\nReservations por canal/status (hc-demo-01):')
    for (const r of ch.rows) console.log(`  ${(r.channel ?? '<null>').padEnd(20)} ${r.status.padEnd(15)} ${r.n}`)

    // RevPAR teste
    const rev = await c.query(`SELECT analytics_revpar_adr('hc-demo-01', CURRENT_DATE - 30, CURRENT_DATE) AS r`)
    console.log('\nRevPAR/ADR (últimos 30d):', JSON.stringify(rev.rows[0].r, null, 2))
  } finally {
    await c.end()
  }
})()
