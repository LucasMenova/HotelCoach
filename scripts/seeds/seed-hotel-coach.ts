/**
 * Mobius Hotel — seed 1 manager user + 1 demo boutique hotel property.
 * Run: npx tsx scripts/seed-hotel-coach.ts
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import dns from 'dns'
import { createClient } from '@supabase/supabase-js'

dns.setDefaultResultOrder('ipv4first')

try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (!m) continue
    const [, key, val] = m
    if (!process.env[key]) process.env[key] = val.replace(/^["']|["']$/g, '')
  }
} catch {
  console.warn('.env.local not found — relying on exported env vars.')
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SECRET_KEY
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const EMAIL = 'lucas@hotelcoach.dev'
// Sem senha padrão no código: a antiga está no histórico do git e foi rotacionada.
const PASSWORD: string = process.env.MH_ADMIN_PASSWORD ?? ''
if (!PASSWORD) {
  console.error('Missing MH_ADMIN_PASSWORD (senha do usuário admin/demo)')
  process.exit(1)
}
const PROPERTY_ID = 'hc-demo-01'
const PROPERTY_NAME = 'Hotel Boutique Demo'
const PROPERTY_LOCATION = 'São Paulo, SP'

async function findAuthUserByEmail(email: string): Promise<string | null> {
  let page = 1
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw error
    const found = data.users.find(u => u.email === email)
    if (found) return found.id
    if (data.users.length < 1000) return null
    page++
  }
}

async function main() {
  console.log(`→ Target: ${SUPABASE_URL}`)

  // 1. Property
  const { error: propErr } = await supabase
    .from('properties')
    .upsert({
      id: PROPERTY_ID,
      name: PROPERTY_NAME,
      location: PROPERTY_LOCATION,
      type: 'primary',
      status: 'active',
      photo_url: 'https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800',
    }, { onConflict: 'id' })
  if (propErr) { console.error('property:', propErr); process.exit(1) }
  console.log(`✓ property ${PROPERTY_ID}`)

  // 2. Hotel (PMS 1:1 with property)
  const { error: hotelErr } = await supabase
    .from('hotels')
    .upsert({
      property_id: PROPERTY_ID,
      trade_name: PROPERTY_NAME,
      legal_name: PROPERTY_NAME + ' Ltda',
      star_rating: 4,
      total_rooms: 0,
      timezone: 'America/Sao_Paulo',
      currency: 'BRL',
      default_check_in_time: '15:00',
      default_check_out_time: '11:00',
    }, { onConflict: 'property_id' })
  if (hotelErr) { console.error('hotel:', hotelErr); process.exit(1) }
  console.log(`✓ hotel`)

  // 3. Auth user (idempotent)
  let userId = await findAuthUserByEmail(EMAIL)
  if (userId) {
    console.log(`✓ auth user exists: ${userId}`)
    // force-reset password in case it was changed
    const { error } = await supabase.auth.admin.updateUserById(userId, {
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { name: 'Lucas', role: 'manager' },
      app_metadata: { role: 'manager' },
    })
    if (error) { console.error('auth update:', error); process.exit(1) }
  } else {
    const { data, error } = await supabase.auth.admin.createUser({
      email: EMAIL,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { name: 'Lucas', role: 'manager' },
      app_metadata: { role: 'manager' },
    })
    if (error) { console.error('auth create:', error); process.exit(1) }
    userId = data.user.id
    console.log(`✓ auth user created: ${userId}`)
  }

  // 4. Ensure profile row has manager role + property_id (RLS needs it)
  const { error: profErr } = await supabase
    .from('profiles')
    .update({
      role: 'manager',
      name: 'Lucas',
      active: true,
      property_id: PROPERTY_ID,
    })
    .eq('auth_user_id', userId)
  if (profErr) { console.error('profile:', profErr); process.exit(1) }
  console.log(`✓ profile role=manager property=${PROPERTY_ID}`)

  // 5. Property membership
  const { error: memErr } = await supabase
    .from('property_memberships')
    .upsert({
      auth_user_id: userId,
      property_id: PROPERTY_ID,
      role: 'manager',
    }, { onConflict: 'auth_user_id,property_id' })
  if (memErr) { console.error('membership:', memErr); process.exit(1) }
  console.log(`✓ membership`)

  console.log('\n═══════════════════════════════════════════')
  console.log('  Mobius Hotel — credenciais')
  console.log('═══════════════════════════════════════════')
  console.log(`  URL:    http://localhost:3000/login`)
  console.log(`  Email:  ${EMAIL}`)
  console.log('  Senha:  (MH_ADMIN_PASSWORD)')
  console.log(`  Hotel:  ${PROPERTY_NAME} (${PROPERTY_ID})`)
  console.log(`  Role:   manager`)
  console.log('═══════════════════════════════════════════\n')
}

main().catch(e => { console.error(e); process.exit(1) })
