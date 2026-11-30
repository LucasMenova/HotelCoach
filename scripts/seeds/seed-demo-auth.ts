/**
 * Creates Supabase Auth accounts for the 10 demo users and links them to
 * existing profiles + property_memberships.
 *
 * Run: npx tsx scripts/seed-demo-auth.ts
 *
 * Reads .env.local automatically. All demo accounts share the same password
 * (DEMO_PASSWORD env var, or default).
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import dns from 'dns'
import { createClient } from '@supabase/supabase-js'
import { users } from '../../src/lib/mock-data'

// macOS + Node 20+ default "verbatim" DNS order can try IPv6 first and hang.
// Force IPv4 first — Supabase Cloudflare edge answers both anyway.
dns.setDefaultResultOrder('ipv4first')

// Load .env.local manually (tsx doesn't auto-load it like Next.js does).
try {
  const envPath = resolve(process.cwd(), '.env.local')
  const raw = readFileSync(envPath, 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (!m) continue
    const [, key, val] = m
    if (!process.env[key]) process.env[key] = val.replace(/^["']|["']$/g, '')
  }
} catch {
  console.warn('⚠️  .env.local not found — expecting env vars to be exported.')
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SECRET_KEY
// Sem fallback: a senha antiga está no histórico do git e foi rotacionada.
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? ''
if (!DEMO_PASSWORD) {
  console.error('Missing DEMO_PASSWORD')
  process.exit(1)
}
const ALL_PROPERTIES = ['sp-alphaville', 'rj-buzios', 'sp-fazenda']
const STAFF_HOME = 'sp-alphaville'

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('❌ Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local.')
  console.error('   Copy .env.local.example → .env.local and fill them in.')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function findAuthUserByEmail(email: string): Promise<string | null> {
  const { data, error } = await supabase.auth.admin.listUsers({ perPage: 200 })
  if (error) return null
  const match = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase())
  return match?.id ?? null
}

async function seedOne(u: (typeof users)[number]) {
  // 1. Ensure profile row exists with stable id ('maira', 'thiago', etc.)
  const { error: upsertErr } = await supabase.from('profiles').upsert(
    {
      id: u.id,
      email: u.email,
      name: u.name,
      phone: u.phone,
      role: u.role,
      staff_role: u.staffRole ?? null,
      avatar: u.avatar ?? null,
      active: u.active,
      property_id: STAFF_HOME,
    },
    { onConflict: 'id' },
  )
  if (upsertErr) throw new Error(`profile upsert ${u.id}: ${upsertErr.message}`)

  // 2. Create auth user (or reuse if already exists)
  let authUserId: string | null = null
  const { data: created, error: createErr } = await supabase.auth.admin.createUser({
    email: u.email,
    password: DEMO_PASSWORD,
    email_confirm: true,
    user_metadata: { name: u.name, role: u.role, phone: u.phone },
    // papel autoritativo (middleware e trigger handle_new_auth_user só confiam em app_metadata)
    app_metadata: { role: u.role },
  })

  if (createErr) {
    if (/already|exists|registered/i.test(createErr.message)) {
      authUserId = await findAuthUserByEmail(u.email)
    } else {
      throw new Error(`createUser ${u.email}: ${createErr.message}`)
    }
  } else {
    authUserId = created.user?.id ?? null
  }
  if (!authUserId) throw new Error(`no auth_user_id for ${u.email}`)

  // 3. Trigger auto-created a duplicate profile with random id — drop it.
  await supabase.from('profiles').delete().eq('auth_user_id', authUserId).neq('id', u.id)

  // 4. Link original profile to this auth user.
  const { error: linkErr } = await supabase
    .from('profiles')
    .update({ auth_user_id: authUserId })
    .eq('id', u.id)
  if (linkErr) throw new Error(`link profile ${u.id}: ${linkErr.message}`)

  // 5. Memberships: owners + manager across all properties, staff in primary only.
  const propertyIds = u.role === 'staff' ? [STAFF_HOME] : ALL_PROPERTIES
  for (const propertyId of propertyIds) {
    const { error: mErr } = await supabase.from('property_memberships').upsert(
      {
        auth_user_id: authUserId,
        property_id: propertyId,
        role: u.role,
      },
      { onConflict: 'auth_user_id,property_id' },
    )
    if (mErr) throw new Error(`membership ${u.id}@${propertyId}: ${mErr.message}`)
  }

  return authUserId
}

async function run() {
  console.log(`🌱 Seeding ${users.length} demo auth accounts @ ${SUPABASE_URL}`)
  console.log(`   Key prefix: ${SERVICE_KEY!.slice(0, 14)}…`)
  console.log(`   Password:   ${DEMO_PASSWORD}\n`)

  // Sanity check: validate the service key works before we start.
  const { error: pingErr } = await supabase.auth.admin.listUsers({ perPage: 1 })
  if (pingErr) {
    console.error(`❌ Service key check failed: ${pingErr.message}`)
    console.error('   Confirm SUPABASE_SECRET_KEY in .env.local is the SERVICE ROLE key')
    console.error('   (dashboard → Project Settings → API → "service_role" or "secret key").')
    process.exit(1)
  }
  console.log('✓ Service key valid — starting seed\n')

  for (const u of users) {
    try {
      const id = await seedOne(u)
      console.log(`✅ ${u.email.padEnd(32)} → ${id}`)
    } catch (err) {
      console.error(`❌ ${u.email}: ${(err as Error).message}`)
    }
  }

  console.log('\nDone. Login with any email + shared password above.')
}

run().then(() => process.exit(0))
