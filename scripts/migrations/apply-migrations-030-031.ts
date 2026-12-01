/**
 * Mobius Hotel — apply migrations 030 + 031 in order.
 *
 *   030: PMS atomicity RPCs (check_in, check_out, cancel, no_show, move_room)
 *        + overbooking EXCLUDE constraint + pms_assert_property_member helper.
 *   031: edit_reservation RPC (depends on 030's pms_assert_property_member).
 *
 * Service role key can't run DDL via PostgREST, so this script opens a
 * direct Postgres connection. Grab DATABASE_URL from Supabase → Project
 * Settings → Database → Connection string (URI, "psql" tab). Use the
 * pooler URL (port 6543) — the direct connection may be blocked from
 * random IPs.
 *
 * Usage:
 *   DATABASE_URL="postgres://postgres.ymqzvsfxwesqahburpvr:[password]@aws-0-sa-east-1.pooler.supabase.com:6543/postgres" \
 *     npx tsx scripts/apply-migrations-030-031.ts
 *
 * Each migration is wrapped in a transaction. If 031 fails we don't
 * rollback 030 (they're independent applies) but we stop so you can
 * diagnose.
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Load .env.local so DATABASE_URL can come from there if Lucas adds it
try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (!m) continue
    const [, key, val] = m
    if (!process.env[key]) process.env[key] = val.replace(/^["']|["']$/g, '')
  }
} catch {
  // silent — maybe DATABASE_URL is exported directly
}

const MIGRATIONS = [
  '030_pms_atomic_and_overbooking.sql',
  '031_edit_reservation.sql',
]

const CONN = process.env.DATABASE_URL

if (!CONN) {
  console.error('DATABASE_URL is required.\n')
  console.error('Grab the connection string from Supabase → Settings → Database')
  console.error('(the URI on the "psql" tab, usually via the Supavisor pooler on port 6543).\n')
  console.error('Option A — export the var and run:')
  console.error('  DATABASE_URL="postgres://..." npx tsx scripts/apply-migrations-030-031.ts\n')
  console.error('Option B — add DATABASE_URL="postgres://..." to .env.local and rerun.\n')
  console.error('Option C — paste each migration file into Supabase → SQL Editor and Run.')
  process.exit(1)
}

async function main() {
  let Client: typeof import('pg').Client
  try {
    Client = (await import('pg')).Client
  } catch {
    console.error('\nThe `pg` package is not installed. Install it once:')
    console.error('  npm install --save-dev pg @types/pg')
    console.error('\nThen rerun this script.')
    process.exit(1)
  }

  const client = new Client({
    connectionString: CONN,
    ssl: { rejectUnauthorized: false },
  })
  console.log(`→ Connecting to ${new URL(CONN!).hostname}`)
  await client.connect()

  let failed = false
  for (const name of MIGRATIONS) {
    const sqlPath = resolve(process.cwd(), 'supabase/migrations', name)
    const sql = readFileSync(sqlPath, 'utf-8')
    console.log(`→ Applying ${name} (${sql.length.toLocaleString()} chars)`)
    try {
      await client.query(sql)
      console.log(`✓ ${name} applied`)
    } catch (err) {
      console.error(`✗ ${name} failed:`)
      console.error(err)
      failed = true
      break
    }
  }

  await client.end()

  if (failed) process.exit(1)

  console.log('\n═══════════════════════════════════════════════════')
  console.log('  ✓ Migrations 030 + 031 applied successfully')
  console.log('═══════════════════════════════════════════════════')
  console.log('  Next: npx tsx scripts/verify-migration-030.ts')
  console.log('  (also validates 031 since edit_reservation depends on 030)')
}

main().catch(e => { console.error(e); process.exit(1) })
