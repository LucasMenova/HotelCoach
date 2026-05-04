import { readFileSync } from 'fs'
import { resolve } from 'path'
import { createClient } from '@supabase/supabase-js'

try {
  const env = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of env.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
  }
} catch {}

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
})

;(async () => {
  // Find profile + auth user
  const { data: prof } = await sb.from('profiles')
    .select('*').eq('email', 'lucas@hotelcoach.dev').single()
  if (!prof) { console.error('NO PROFILE'); process.exit(1) }
  console.log('Profile:', { id: prof.id, role: prof.role, auth_user_id: prof.auth_user_id })

  const authUserId = prof.auth_user_id ?? '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'

  // Insert memberships in all 3 properties as owner
  const props = ['hc-demo-01', 'hc-demo-02', 'hc-demo-03']
  for (const propId of props) {
    const { error } = await sb.from('property_memberships').upsert({
      auth_user_id: authUserId,
      property_id: propId,
      role: 'owner',
    }, { onConflict: 'auth_user_id,property_id' })
    if (error) console.log(`  ${propId} ERR:`, error.message)
    else console.log(`  ${propId} OK`)
  }

  // Verify
  const { data: mems } = await sb.from('property_memberships')
    .select('*').eq('auth_user_id', authUserId)
  console.log(`\nFinal memberships for lucas: ${mems?.length ?? 0}`)
  for (const m of mems ?? []) console.log(`  ${m.property_id} role=${m.role}`)

  process.exit(0)
})()
