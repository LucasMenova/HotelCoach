/**
 * Apply migration 103 — LGPD compliance package.
 *
 * Usa DATABASE_URL do .env.local (já populado).
 * Run: npx tsx scripts/migrations/apply-migration-103.ts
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

const MIGRATION = '103_lgpd_compliance.sql'
const CONN = process.env.DATABASE_URL

if (!CONN) {
  console.error('DATABASE_URL ausente em .env.local')
  process.exit(1)
}

async function main() {
  const { Client } = await import('pg')
  const sqlPath = resolve(process.cwd(), 'supabase/migrations', MIGRATION)
  const sql = readFileSync(sqlPath, 'utf-8')

  const client = new Client({
    connectionString: CONN,
    ssl: { rejectUnauthorized: false },
  })
  console.log(`→ Connecting to ${new URL(CONN!).hostname}`)
  await client.connect()
  console.log(`→ Applying ${MIGRATION} (${sql.length.toLocaleString()} chars)`)

  try {
    await client.query(sql)
    console.log('✓ Migration 103 applied — LGPD compliance ativo')
  } catch (err) {
    console.error('✗ Migration failed:')
    console.error(err)
    process.exitCode = 1
  } finally {
    await client.end()
  }
}

main()
