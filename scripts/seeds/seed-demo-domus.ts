/**
 * Seed demo accounts adaptado pro Mobius Hotel (single-tenant em hc-demo-01).
 * Substitui o seed-demo-auth.ts legado que usava 3 properties Casa Coach
 * (sp-alphaville/rj-buzios/sp-fazenda) que não existem mais no schema atual.
 *
 * Idempotente: se o user já existe, RESETA a senha pra DEMO_PASSWORD.
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { createClient } from '@supabase/supabase-js'
import { users } from '../../src/lib/mock-data'

try {
  const env = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of env.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
  }
} catch {}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SERVICE_KEY = process.env.SUPABASE_SECRET_KEY!
// Sem fallback: a senha antiga está no histórico do git e foi rotacionada.
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? ''
if (!DEMO_PASSWORD) {
  console.error('Missing DEMO_PASSWORD')
  process.exit(1)
}
const PROPERTY_ID = process.env.DEMO_PROPERTY_ID || 'hc-demo-01'

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function findAuthUserByEmail(email: string): Promise<string | null> {
  const { data, error } = await supabase.auth.admin.listUsers({ perPage: 200 })
  if (error) return null
  return data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase())?.id ?? null
}

async function seedOne(u: (typeof users)[number]) {
  // 1. Profile (id estável: 'maira', 'fernanda', etc.)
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
      property_id: PROPERTY_ID,
    },
    { onConflict: 'id' },
  )
  if (upsertErr) throw new Error(`profile upsert ${u.id}: ${upsertErr.message}`)

  // 2. Auth user — cria ou reseta senha
  let authUserId = await findAuthUserByEmail(u.email)
  if (authUserId) {
    const { error: updErr } = await supabase.auth.admin.updateUserById(authUserId, {
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: { name: u.name, role: u.role, phone: u.phone },
      // papel autoritativo (middleware e trigger handle_new_auth_user só confiam em app_metadata)
      app_metadata: { role: u.role },
    })
    if (updErr) throw new Error(`updateUser ${u.email}: ${updErr.message}`)
  } else {
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email: u.email,
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: { name: u.name, role: u.role, phone: u.phone },
      // papel autoritativo (middleware e trigger handle_new_auth_user só confiam em app_metadata)
      app_metadata: { role: u.role },
    })
    if (createErr) throw new Error(`createUser ${u.email}: ${createErr.message}`)
    authUserId = created.user?.id ?? null
  }
  if (!authUserId) throw new Error(`no auth_user_id for ${u.email}`)

  // 3. Tira profile duplicado (trigger pode ter criado)
  await supabase.from('profiles').delete().eq('auth_user_id', authUserId).neq('id', u.id)

  // 4. Linka profile estável ao auth user
  const { error: linkErr } = await supabase
    .from('profiles')
    .update({ auth_user_id: authUserId })
    .eq('id', u.id)
  if (linkErr) throw new Error(`link profile ${u.id}: ${linkErr.message}`)

  // 5. Membership na property hc-demo-01 (todos)
  const { error: mErr } = await supabase.from('property_memberships').upsert(
    { auth_user_id: authUserId, property_id: PROPERTY_ID, role: u.role },
    { onConflict: 'auth_user_id,property_id' },
  )
  if (mErr) throw new Error(`membership ${u.id}@${PROPERTY_ID}: ${mErr.message}`)

  return authUserId
}

async function run() {
  console.log(`🌱 Seeding ${users.length} demo accounts @ ${SUPABASE_URL}`)
  console.log(`   Property: ${PROPERTY_ID}`)
  console.log(`   Password: ${DEMO_PASSWORD}\n`)

  const { error: pingErr } = await supabase.auth.admin.listUsers({ perPage: 1 })
  if (pingErr) {
    console.error(`❌ Service key invalid: ${pingErr.message}`)
    process.exit(1)
  }

  let ok = 0
  let fail = 0
  for (const u of users) {
    try {
      const id = await seedOne(u)
      console.log(`✅ ${u.email.padEnd(32)} → ${id}`)
      ok++
    } catch (err) {
      console.error(`❌ ${u.email}: ${(err as Error).message}`)
      fail++
    }
  }

  console.log(`\nResumo: ${ok} ok / ${fail} falha`)
}

run().then(() => process.exit(0))
