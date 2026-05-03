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
  const patterns = ['forecast', 'dre', 'yield', 'guest_crm', 'timeline']
  for (const pat of patterns) {
    const r = await c.query<{ proname: string; args: string }>(
      `SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname LIKE '%${pat}%'
       ORDER BY p.proname`
    )
    console.log(`\n=== ${pat} (${r.rows.length}) ===`)
    r.rows.forEach((x) => console.log(`  ${x.proname}(${x.args})`))
  }
  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
