/**
 * Idempotent: lista todos os auth users existentes no Supabase,
 * checa se cada email demo (de mock-data.users) existe, e RESETA a
 * senha pro DEMO_PASSWORD compartilhado.
 *
 * Uso quando o seed-demo-auth.ts foi rodado mas a senha mudou (ou
 * foi rodado sem DEMO_PASSWORD configurado e a default não bate).
 *
 * Não cria users novos — pra isso, rode seed-demo-auth.ts.
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { createClient } from '@supabase/supabase-js'
import { users } from '../../src/lib/mock-data'

// Load .env.local
try {
  const envPath = resolve(process.cwd(), '.env.local')
  const env = readFileSync(envPath, 'utf-8')
  for (const line of env.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
    if (m && !process.env[m[1]]) {
      let v = m[2]
      v = v.replace(/^"|"$/g, '').replace(/^'|'$/g, '')
      process.env[m[1]] = v
    }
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

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function main() {
  console.log(`🔑 Reset demo passwords @ ${SUPABASE_URL}`)
  console.log(`   New password: ${DEMO_PASSWORD}\n`)

  const { data, error } = await supabase.auth.admin.listUsers({ perPage: 200 })
  if (error) {
    console.error(`❌ listUsers: ${error.message}`)
    process.exit(1)
  }

  const byEmail = new Map<string, string>()
  for (const u of data.users) {
    if (u.email) byEmail.set(u.email.toLowerCase(), u.id)
  }

  console.log(`Found ${data.users.length} auth users in this Supabase\n`)

  let okCount = 0
  let missingCount = 0

  for (const u of users) {
    const authId = byEmail.get(u.email.toLowerCase())
    if (!authId) {
      console.log(`⚠ ${u.email.padEnd(32)} — não existe (rode seed-demo-auth.ts)`)
      missingCount++
      continue
    }
    const { error: updErr } = await supabase.auth.admin.updateUserById(authId, {
      password: DEMO_PASSWORD,
      email_confirm: true,
    })
    if (updErr) {
      console.error(`❌ ${u.email}: ${updErr.message}`)
      continue
    }
    console.log(`✅ ${u.email.padEnd(32)} senha resetada`)
    okCount++
  }

  console.log(`\nResumo: ${okCount} ok / ${missingCount} faltando`)
}

main().then(() => process.exit(0))
