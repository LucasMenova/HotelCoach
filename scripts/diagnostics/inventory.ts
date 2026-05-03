/**
 * Inventário do banco — lista todas as tabelas em public + count por
 * tabela, agrupando por módulo. Output usado pra identificar gaps de
 * seed antes da população massiva.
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

const CONN = process.env.DATABASE_URL
if (!CONN) { console.error('DATABASE_URL missing'); process.exit(1) }

async function main() {
  const { Client } = await import('pg')
  const c = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  await c.connect()

  // Lista de todas as tabelas em public
  const tables = await c.query<{ tname: string }>(
    `SELECT tablename AS tname FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
  )

  const counts: { tname: string; total: number; demo: number }[] = []

  for (const { tname } of tables.rows) {
    try {
      const total = await c.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM ${tname}`)
      let demo = 0
      // Tenta filtrar por property_id pra ver quanto pertence ao hc-demo-01
      try {
        const d = await c.query<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM ${tname} WHERE property_id = 'hc-demo-01'`
        )
        demo = d.rows[0]?.c ?? 0
      } catch { /* tabela sem property_id */ }
      counts.push({ tname, total: total.rows[0]?.c ?? 0, demo })
    } catch (e) {
      counts.push({ tname, total: -1, demo: -1 })
    }
  }

  // Agrupa por prefix
  const groups: Record<string, typeof counts> = {}
  for (const row of counts) {
    let prefix = 'core'
    if (row.tname.startsWith('mob_')) prefix = 'mobius'
    else if (row.tname.startsWith('fb_')) prefix = 'f&b'
    else if (row.tname.startsWith('spa_')) prefix = 'spa'
    else if (row.tname.startsWith('event_') || row.tname.startsWith('events')) prefix = 'mice'
    else if (row.tname.startsWith('channel_')) prefix = 'channels'
    else if (row.tname.match(/^(housekeeping|maintenance|cleaning|laundry|inventory|shopping|deliveries|tasks|protocols|checklists)/)) prefix = 'operations'
    else if (row.tname.match(/^(reservations|reservation_items|folios|folio_items|hotel_guests|guest_stays|rooms|room_types|rate_plans|rates|hotels|properties|profiles|staff_members|property_memberships)/)) prefix = 'pms'
    else if (row.tname.match(/^(reviews|surveys|nps|loyalty|guest_crm|guest_)/)) prefix = 'crm'
    else if (row.tname.match(/^(marketing|campaign|template)/)) prefix = 'marketing'
    else if (row.tname.match(/^(yield|forecast|budget|analytics|reports|night_audit|cash)/)) prefix = 'finance'
    else if (row.tname.match(/^(audit|event_log|fiscal|payments|billing|invoices)/)) prefix = 'compliance'
    else if (row.tname.match(/^(pre_check|waitlist|rooming|groups|corporate|contracts|documents|policies|preferences|packages|promo)/)) prefix = 'guest_journey'
    else if (row.tname.match(/^(notifications|push|chat|messages|threads)/)) prefix = 'comms'
    else if (row.tname.match(/^(lost_found)/)) prefix = 'operations'
    if (!groups[prefix]) groups[prefix] = []
    groups[prefix].push(row)
  }

  console.log(`📊 INVENTÁRIO DE TABELAS · ${tables.rows.length} tabelas em public\n`)
  for (const [grp, rows] of Object.entries(groups).sort()) {
    console.log(`── ${grp.toUpperCase()} (${rows.length} tabelas) ──`)
    for (const r of rows) {
      const flag = r.total === 0 ? '⚠️  VAZIA' :
                   r.demo === 0 && r.total > 0 ? '🔵 sem demo' :
                   r.demo < 3 ? '🟡 pouco' : '✓'
      console.log(`  ${flag.padEnd(12)} ${r.tname.padEnd(40)} total=${r.total.toString().padStart(5)} · demo=${r.demo}`)
    }
    console.log('')
  }

  // Resumo
  const empty = counts.filter(r => r.total === 0)
  const lowDemo = counts.filter(r => r.demo < 3 && r.demo >= 0 && r.total > 0)
  console.log(`\n📋 RESUMO:`)
  console.log(`  ${empty.length} tabelas VAZIAS:`, empty.map(r => r.tname).join(', '))
  console.log(`  ${lowDemo.length} tabelas com pouco demo (<3 registros em hc-demo-01)`)

  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
