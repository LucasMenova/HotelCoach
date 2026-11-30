/**
 * onboard-partner.ts — provisiona conta de sócio (owner) no Mobius Hotel.
 *
 * O que faz:
 *   1. Cria entry em auth.users via Supabase Admin API
 *   2. Cria row em profiles (id text PK = profile-{slug}-{ts})
 *   3. Cria row em property_memberships(role='owner', property_id='hc-demo-01')
 *   4. Atualiza app_metadata.role = 'owner' (autoritativo pro middleware)
 *
 * Uso:
 *   npx tsx scripts/onboard-partner.ts <email> "<full name>" [--password=...] [--property=hc-demo-01]
 *
 * Senha: ONBOARD_PASSWORD (env) ou --password=. Se ambos omitidos, gera senha forte aleatória.
 *
 * Idempotente: se email já existe, atualiza membership + role e devolve
 * "already exists" (não recria nem reseta senha).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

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

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SERVICE_KEY = process.env.SUPABASE_SECRET_KEY!
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Faltam NEXT_PUBLIC_SUPABASE_URL ou SUPABASE_SECRET_KEY')
  process.exit(1)
}

// CLI
const args = process.argv.slice(2)
const email = args[0]
const fullName = args[1]
// Preferir ONBOARD_PASSWORD (env) a --password=: argumento de linha de comando
// aparece em `ps` e no histórico do shell.
const passwordArg = process.env.ONBOARD_PASSWORD || args.find((a) => a.startsWith('--password='))?.slice('--password='.length)
const propertyArg = args.find((a) => a.startsWith('--property='))?.split('=')[1] || 'hc-demo-01'
const roleArg = (args.find((a) => a.startsWith('--role='))?.split('=')[1] || 'owner') as 'owner' | 'manager' | 'staff'

if (!email || !fullName) {
  console.error('Uso: tsx scripts/onboard-partner.ts <email> "<full name>" [--password=...] [--property=hc-demo-01] [--role=owner]')
  process.exit(1)
}

function generatePassword(): string {
  // 16 chars, mix alphanum + 2 simbolos seguros pra clipboard
  const bytes = randomBytes(16)
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < 16; i++) out += chars[bytes[i] % chars.length]
  return out + '!2'
}

async function main() {
  const { createClient } = await import('@supabase/supabase-js')
  const sb = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const password = passwordArg || generatePassword()
  const profileId = `profile-${email.split('@')[0].replace(/[^a-z0-9]/gi, '')}-${Date.now()}`

  console.log(`\n→ Onboarding ${email} (${fullName}) as ${roleArg} em ${propertyArg}`)

  // 1. Check se user já existe
  const existing = await sb.auth.admin.listUsers()
  const found = existing.data.users.find((u) => u.email === email)

  let authUserId: string
  if (found) {
    console.log(`  • auth user existe (${found.id}) — atualizando metadata + membership`)
    authUserId = found.id
    await sb.auth.admin.updateUserById(found.id, {
      app_metadata: { ...found.app_metadata, role: roleArg, admin_access: roleArg === 'owner' },
    })
  } else {
    const { data, error } = await sb.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // pula confirmação por email — útil pra ambiente controlado
      user_metadata: { full_name: fullName, role: roleArg },
      app_metadata: { role: roleArg, admin_access: roleArg === 'owner' },
    })
    if (error || !data.user) {
      console.error('✗ Falha criando auth user:', error?.message)
      process.exit(1)
    }
    authUserId = data.user.id
    console.log(`  ✓ auth user criado (${authUserId})`)
  }

  // 2. Profile
  const existingProfile = await sb
    .from('profiles')
    .select('id')
    .eq('auth_user_id', authUserId)
    .maybeSingle()

  if (existingProfile.data?.id) {
    console.log(`  • profile existe (${existingProfile.data.id})`)
    await sb.from('profiles').update({
      name: fullName, email, role: roleArg, active: true, property_id: propertyArg,
    }).eq('id', existingProfile.data.id)
  } else {
    const { error } = await sb.from('profiles').insert({
      id: profileId,
      auth_user_id: authUserId,
      name: fullName,
      email,
      role: roleArg,
      active: true,
      property_id: propertyArg,
    })
    if (error) {
      console.error('✗ Falha criando profile:', error.message)
      process.exit(1)
    }
    console.log(`  ✓ profile criado (${profileId})`)
  }

  // 3. Property membership
  const { error: memErr } = await sb.from('property_memberships').upsert({
    auth_user_id: authUserId,
    property_id: propertyArg,
    role: roleArg,
  }, { onConflict: 'auth_user_id,property_id' })

  if (memErr) {
    console.error('✗ Falha criando membership:', memErr.message)
    process.exit(1)
  }
  console.log(`  ✓ property_membership(auth_user_id=${authUserId}, property_id=${propertyArg}, role=${roleArg})`)

  // 4. Resumo
  console.log('\n═══════════════════════════════════════════')
  console.log(`✓ ${email} pronto pra logar`)
  console.log('═══════════════════════════════════════════')
  console.log(`URL:      https://domus-nu-three.vercel.app/login`)
  console.log(`Email:    ${email}`)
  if (!found) {
    console.log(`Senha:    ${password}`)
    console.log(`(senha aleatória gerada — copie agora, não imprimimos de novo)`)
  } else {
    console.log(`Senha:    (não alterada — user já existia)`)
  }
  console.log(`Role:     ${roleArg}`)
  console.log(`Property: ${propertyArg}`)
  console.log('═══════════════════════════════════════════\n')

  // Persiste em arquivo local pra Lucas conseguir releembrar se perder
  if (!found && !passwordArg) {
    writeFileSync(`.partner-${email.split('@')[0]}.creds`,
      `# AUTO-GENERATED · NÃO COMITAR\nemail=${email}\npassword=${password}\nrole=${roleArg}\nproperty=${propertyArg}\ncreated=${new Date().toISOString()}\n`,
      { mode: 0o600 },
    )
    console.log(`(senha também salva em .partner-${email.split('@')[0]}.creds — gitignored)\n`)
  }
}

main().catch((e) => {
  console.error('FATAL:', e)
  process.exit(2)
})
