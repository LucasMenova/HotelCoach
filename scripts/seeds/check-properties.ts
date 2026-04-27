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
  const { data, error } = await sb.from('properties').select('id, name, status').order('id')
  if (error) { console.error(error.message); process.exit(1) }
  console.log('Properties no Supabase:')
  for (const p of data ?? []) console.log(`  ${p.id} — ${p.name} [${p.status}]`)
  process.exit(0)
})()
