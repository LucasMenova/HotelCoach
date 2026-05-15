/**
 * Apply migration 104 — LGPD compliance fix (schema-correct).
 *
 * Run: npx tsx scripts/migrations/apply-migration-104.ts
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'

function loadEnv() {
  try {
    const raw = readFileSync('.env.local', 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
      if (m) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  } catch {}
}
loadEnv()

const MIGRATION = '104_lgpd_compliance_fix.sql'
const CONN = process.env.DATABASE_URL
if (!CONN) { console.error('DATABASE_URL ausente'); process.exit(1) }

async function main() {
  const { Client } = await import('pg')
  const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations', MIGRATION), 'utf-8')
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  await client.connect()
  console.log(`→ Applying ${MIGRATION}`)
  try {
    await client.query(sql)
    console.log('✓ Migration 104 applied')
  } catch (err) {
    console.error('✗ Migration failed:', err)
    process.exitCode = 1
  } finally {
    await client.end()
  }
}
main()
