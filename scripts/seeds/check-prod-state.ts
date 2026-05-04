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
  // 1) Por property
  const props = (await sb.from('properties').select('id, name')).data ?? []
  console.log('=== Por property ===')
  for (const p of props) {
    const reservs = (await sb.from('reservations').select('id', { count: 'exact', head: true }).eq('property_id', p.id)).count ?? 0
    const guests = (await sb.from('hotel_guests').select('id', { count: 'exact', head: true }).eq('property_id', p.id)).count ?? 0
    const rooms = (await sb.from('rooms').select('id', { count: 'exact', head: true }).eq('property_id', p.id)).count ?? 0
    const folios = (await sb.from('folios').select('id', { count: 'exact', head: true }).eq('property_id', p.id)).count ?? 0
    console.log(`  ${p.id} (${p.name})`)
    console.log(`    reservations=${reservs} guests=${guests} rooms=${rooms} folios=${folios}`)
  }

  // 2) Memberships do lucas@hotelcoach.dev
  console.log('\n=== Profile lucas@hotelcoach.dev ===')
  const { data: prof } = await sb.from('profiles').select('*').eq('email', 'lucas@hotelcoach.dev').limit(1)
  if (!prof?.length) {
    console.log('  PROFILE NÃO ENCONTRADO')
  } else {
    const p = prof[0]
    console.log(`  id=${p.id} email=${p.email} role=${p.role ?? '-'}`)
    const { data: mems } = await sb.from('memberships').select('*').eq('profile_id', p.id)
    console.log(`  Memberships: ${mems?.length ?? 0}`)
    for (const m of mems ?? []) {
      console.log(`    property_id=${m.property_id} role=${m.role}`)
    }
  }

  // 3) auth.users (via admin API) pra confirmar user existe
  const { data: au } = await sb.auth.admin.listUsers()
  const lucas = au?.users?.find(u => u.email === 'lucas@hotelcoach.dev')
  console.log('\n=== auth.users ===')
  if (lucas) console.log(`  id=${lucas.id} email=${lucas.email} confirmed=${!!lucas.email_confirmed_at}`)
  else console.log('  USER NÃO ENCONTRADO em auth')

  process.exit(0)
})()
