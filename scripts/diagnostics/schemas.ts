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
  const tables = ['housekeeping_tasks', 'maintenance_tickets', 'cashier_sessions',
                  'night_audits', 'channel_sync_log', 'wellness_automation_logs',
                  'cash_closures', 'promo_code_uses', 'event_log']
  for (const t of tables) {
    const cols = await c.query(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`, [t])
    console.log(`\n=== ${t} (${cols.rows.length} cols) ===`)
    cols.rows.forEach((r: any) => console.log(`  ${r.column_name.padEnd(30)} ${r.data_type.padEnd(20)} ${r.is_nullable === 'NO' ? 'NOT NULL' : 'null'} ${r.column_default ? `default ${r.column_default.slice(0,40)}` : ''}`))
  }
  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
