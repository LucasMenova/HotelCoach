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
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  await client.connect()
  for (const file of ['087_sprint28_fb_pos_core.sql', '088_sprint28_fb_seed.sql']) {
    const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations', file), 'utf-8')
    console.log(`→ Applying ${file} (${sql.length.toLocaleString()} chars)`)
    try {
      await client.query(sql)
      console.log(`✓ ${file} applied`)
    } catch (err) {
      console.error(`✗ ${file} failed:`, err)
      process.exitCode = 1
      break
    }
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
