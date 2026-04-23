/**
 * Apply migration 035 — cash_closures table + close_cash_day/preview RPCs.
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'

try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (!m) continue
    const [, key, val] = m
    if (!process.env[key]) process.env[key] = val.replace(/^["']|["']$/g, '')
  }
} catch {}

const CONN = process.env.DATABASE_URL
if (!CONN) { console.error('DATABASE_URL missing'); process.exit(1) }

async function main() {
  const { Client } = await import('pg')
  const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations', '035_cash_close.sql'), 'utf-8')
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  console.log(`→ ${new URL(CONN!).hostname}`)
  await client.connect()
  console.log(`→ Applying 035 (${sql.length.toLocaleString()} chars)`)
  try {
    await client.query(sql)
    console.log('✓ Migration 035 applied')
  } catch (err) {
    console.error('✗ Migration failed:', err)
    process.exitCode = 1
  } finally {
    await client.end()
  }
}

main().catch(e => { console.error(e); process.exit(1) })
