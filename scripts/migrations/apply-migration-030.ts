/**
 * Mobius Hotel — apply migration 030 (PMS atomicity + overbooking prevention).
 *
 * The Supabase service role key can't run DDL via PostgREST, so this
 * script opens a direct Postgres connection. Grab DATABASE_URL from
 * Supabase → Project Settings → Database → Connection string (URI, "psql"
 * tab). Use the pooled URL if you want to avoid leaking a superuser
 * connection slot.
 *
 * Usage:
 *   # Paste the connection string (don't commit it!)
 *   DATABASE_URL="postgres://postgres.ymqzvsfxwesqahburpvr:[password]@aws-X.pooler.supabase.com:6543/postgres" \
 *     npx tsx scripts/apply-migration-030.ts
 *
 * Alternative (without the CLI): open Supabase → SQL Editor, paste the
 * contents of supabase/migrations/030_pms_atomic_and_overbooking.sql,
 * press "Run". This script just automates that step.
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'

const MIGRATION = '030_pms_atomic_and_overbooking.sql'
const CONN = process.env.DATABASE_URL

if (!CONN) {
  console.error('DATABASE_URL is required.\n')
  console.error('Grab the connection string from Supabase → Settings → Database')
  console.error('(the URI on the "psql" tab), then rerun with:\n')
  console.error('  DATABASE_URL="postgres://..." npx tsx scripts/apply-migration-030.ts\n')
  console.error('Or skip this script entirely and paste the SQL file into')
  console.error('the Supabase dashboard SQL editor.')
  process.exit(1)
}

async function main() {
  // Lazy import so users without `pg` installed still see the clear
  // instructions from the URL check above.
  let Client: typeof import('pg').Client
  try {
    Client = (await import('pg')).Client
  } catch {
    console.error('\nThe `pg` package is not installed. Install it once:')
    console.error('  npm install --save-dev pg @types/pg')
    console.error('\nThen rerun this script.')
    process.exit(1)
  }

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
    console.log('✓ Migration applied')
  } catch (err) {
    console.error('✗ Migration failed:')
    console.error(err)
    process.exitCode = 1
  } finally {
    await client.end()
  }
}

main()
