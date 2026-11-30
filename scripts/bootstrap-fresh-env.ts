/**
 * bootstrap-fresh-env.ts — provisiona ambiente Mobius Hotel do ZERO.
 *
 * Pré-requisitos (Diego precisa ter feito MANUAL antes de rodar isso):
 *   1. Criou projeto Supabase próprio em sa-east-1
 *   2. Preencheu .env.local com:
 *      - NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
 *      - NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
 *      - SUPABASE_SECRET_KEY=sb_secret_... (service role)
 *      - DATABASE_URL=postgres://...pooler.supabase.com:6543/postgres
 *      - ANTHROPIC_API_KEY=sk-ant-... (opcional, sem isso OCR não roda)
 *      - VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (opcional, sem isso push falha)
 *      - MH_ADMIN_PASSWORD   senha do owner/admin (obrigatória, gere uma forte)
 *      - MH_PARTNER_PASSWORD senha do sócio (obrigatória, gere uma forte)
 *      - DEMO_PASSWORD       senha das contas demo (obrigatória)
 *   3. Instalou supabase CLI: `brew install supabase/tap/supabase` (Mac) ou
 *      `scoop install supabase` (Windows)
 *   4. Linkou o CLI ao projeto: `supabase link --project-ref <ref>`
 *
 * Uso:
 *   npx tsx scripts/bootstrap-fresh-env.ts
 *
 * Idempotente em quase tudo (ON CONFLICT DO NOTHING). Pode ser rodado de
 * novo se algo falhar no meio — só vai pular o que já existe.
 *
 * Etapas (em ordem):
 *   1. Validar env vars + Supabase reachable
 *   2. Habilitar extensões pg_cron + pg_net + pgcrypto
 *   3. Aplicar 104 migrations via pg client direto
 *   4. Setar Vault secrets (INTERNAL_EVENT_KEY + PLATFORM_FUNCTION_URL)
 *   5. Deploy 5 edge functions (instruções, não automatiza — exige CLI)
 *   6. Rodar 7 seeds na ordem: seed.ts → seed-hotel-coach.ts →
 *      seed-pms-mock.ts → seed-mock-sprint5-4c.ts → seed-mock-sprint6-7.ts →
 *      seed-reports-data.ts → seed-full-mock.ts
 *   7. Provisionar 10 demo auth users (seed-demo-domus.ts)
 *   8. Provisionar Lucas (admin) + Diego (owner)
 *   9. Popular tabelas vivas (seed-demo-data.mjs: OTAs, surveys, etc)
 *  10. Bootstrap admin no app_config
 *  11. Rodar diag:final pra validar
 *
 * Tempo estimado: 5-10 min num projeto Supabase fresco.
 */
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { createClient } from '@supabase/supabase-js'

const ROOT = process.cwd()
const SEED_DIR = join(ROOT, 'scripts/seeds')
const MIG_DIR = join(ROOT, 'supabase/migrations')

// ───────── env ─────────
function loadEnv() {
  try {
    const raw = readFileSync('.env.local', 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  } catch {}
}
loadEnv()

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', cyan: '\x1b[36m',
}

function header(n: number, name: string) {
  console.log(`\n${C.bold}${C.cyan}━━━ ETAPA ${n} · ${name} ━━━${C.reset}`)
}
function ok(msg: string) { console.log(`  ${C.green}✓${C.reset} ${msg}`) }
function warn(msg: string) { console.log(`  ${C.yellow}⚠${C.reset} ${msg}`) }
function fail(msg: string) { console.log(`  ${C.red}✗${C.reset} ${msg}`) }
function info(msg: string) { console.log(`  ${C.dim}${msg}${C.reset}`) }

async function main() {
  console.log(`\n${C.bold}${C.cyan}╔════════════════════════════════════════════════════════╗`)
  console.log(`║   DOMUS HOTEL · BOOTSTRAP DE AMBIENTE NOVO            ║`)
  console.log(`╚════════════════════════════════════════════════════════╝${C.reset}`)
  console.log(`${C.dim}Provisiona Supabase + edges + seeds + admin/Diego do zero.${C.reset}`)

  // ═════ ETAPA 1 · Validar env ═════
  header(1, 'Validar env vars')
  // MH_ADMIN_PASSWORD / MH_PARTNER_PASSWORD / DEMO_PASSWORD: obrigatórias, sem
  // valor padrão no código (as antigas estão no histórico do git e foram rotacionadas).
  const REQ = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'DATABASE_URL',
               'MH_ADMIN_PASSWORD', 'MH_PARTNER_PASSWORD', 'DEMO_PASSWORD']
  for (const k of REQ) {
    if (!process.env[k]) { fail(`${k} ausente em .env.local`); process.exit(1) }
    ok(`${k} presente`)
  }
  if (!process.env.ANTHROPIC_API_KEY) warn('ANTHROPIC_API_KEY ausente — OCR de notas fiscais não vai funcionar')

  const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const SERVICE_KEY = process.env.SUPABASE_SECRET_KEY!
  const ADMIN_PASSWORD = process.env.MH_ADMIN_PASSWORD!
  const PARTNER_PASSWORD = process.env.MH_PARTNER_PASSWORD!

  // ═════ ETAPA 2 · Supabase reachable ═════
  header(2, 'Validar Supabase reachable')
  const sb = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  try {
    const { error } = await sb.from('properties').select('id').limit(1)
    if (error && error.code !== '42P01') throw error
    ok(`Conectou em ${new URL(SUPABASE_URL).hostname}`)
    if (error?.code === '42P01') info('Banco vazio — migrations precisam rodar (próxima etapa)')
  } catch (e: any) {
    fail(`Não consegue conectar: ${e.message}`)
    process.exit(1)
  }

  // ═════ ETAPA 3 · pg extensions ═════
  header(3, 'Habilitar pg_cron + pg_net + pgcrypto')
  info('Recomendação: habilitar via Supabase Dashboard → Database → Extensions')
  info('Extensões necessárias: pg_cron · pg_net · pgcrypto · uuid-ossp')
  warn('Não automatizamos isso — exige permissão de superuser no painel')

  // ═════ ETAPA 4 · Migrations ═════
  header(4, 'Aplicar 104 migrations')
  try {
    info('Usando supabase CLI: `supabase db push`')
    info('(se preferir manual, paste cada arquivo SQL no SQL Editor do dashboard)')
    try {
      execSync('supabase db push', { stdio: 'inherit', cwd: ROOT })
      ok('Migrations aplicadas via supabase CLI')
    } catch {
      warn('supabase CLI não rodou. Tente: `supabase link --project-ref <ref>` antes')
      warn('OU rode manualmente cada migration via SQL Editor do dashboard')
      info('Alternativa: usar scripts/migrations/apply-migration-<N>.ts individualmente')
    }
  } catch (e: any) {
    fail(`Migrations: ${e.message}`)
  }

  // ═════ ETAPA 5 · Vault secrets ═════
  header(5, 'Vault secrets')
  info('Setar manualmente via Supabase Dashboard → Settings → Vault:')
  info(`  INTERNAL_EVENT_KEY = $(openssl rand -hex 32)`)
  info(`  PLATFORM_FUNCTION_URL = ${SUPABASE_URL}/functions/v1/platform`)
  info('Também setar como Edge Function secrets (Settings → Edge Functions)')
  warn('Não automatizamos isso — requer acesso ao dashboard via UI')

  // ═════ ETAPA 6 · Deploy edge functions ═════
  header(6, 'Deploy 5 edge functions')
  const edges = ['identity', 'platform', 'finance-intel', 'operations', 'wellness']
  for (const ep of edges) {
    try {
      execSync(`supabase functions deploy --no-verify-jwt ${ep}`, { stdio: 'pipe', cwd: ROOT, timeout: 60000 })
      ok(`${ep} deployed`)
    } catch (e: any) {
      warn(`${ep}: rodar manualmente \`supabase functions deploy --no-verify-jwt ${ep}\``)
    }
  }

  // ═════ ETAPA 7 · Seeds em ordem ═════
  header(7, 'Aplicar seeds (sequência crítica)')
  const seedSequence = [
    'seed.ts',                    // 1. Base (budgets, checklists)
    'seed-hotel-coach.ts',        // 2. 1 hotel + 1 manager
    'seed-pms-mock.ts',           // 3. PMS (reservations, rates, hotel_guests, folios)
    'seed-mock-sprint5-4c.ts',    // 4. Channel Manager
    'seed-mock-sprint6-7.ts',     // 5. City ledger, cashier
    'seed-reports-data.ts',       // 6. Backfill source_category
    'seed-full-mock.ts',          // 7. Mock todas as áreas (depende de 2+3)
  ]
  for (const seed of seedSequence) {
    try {
      info(`Rodando seed: ${seed}`)
      execSync(`npx tsx scripts/seeds/${seed}`, { stdio: 'inherit', cwd: ROOT, timeout: 120000 })
      ok(`${seed} concluído`)
    } catch (e: any) {
      fail(`${seed} falhou. Verifique log acima. Bootstrap continua.`)
    }
  }

  // ═════ ETAPA 8 · Auth users ═════
  header(8, 'Provisionar 10 demo Auth users')
  try {
    execSync('npx tsx scripts/seeds/seed-demo-domus.ts', { stdio: 'inherit', cwd: ROOT, timeout: 60000 })
    ok('10 demo users provisionados')
  } catch {
    warn('seed-demo-domus falhou. Pode ser idempotência (usuários já existem).')
  }

  // ═════ ETAPA 9 · Provisionar Lucas (admin) + Diego (owner) ═════
  header(9, 'Provisionar admin + sócio')
  // Senhas vêm do ambiente (obrigatórias, sem valor padrão no código) e
  // passam ao filho por variável — nunca pela linha de comando.
  try {
    execSync(`npx tsx scripts/onboard-partner.ts lucas@hotelcoach.dev "Lucas Lacerda" --role=owner`, {
      stdio: 'inherit', cwd: ROOT, timeout: 30000,
      env: { ...process.env, ONBOARD_PASSWORD: ADMIN_PASSWORD },
    })
    ok('Lucas (admin) provisionado')
  } catch { warn('Lucas onboarding pode já estar feito') }

  try {
    execSync(`npx tsx scripts/onboard-partner.ts diego@menova.tech "Diego Menova" --role=owner`, {
      stdio: 'inherit', cwd: ROOT, timeout: 30000,
      env: { ...process.env, ONBOARD_PASSWORD: PARTNER_PASSWORD },
    })
    ok('Diego (sócio) provisionado')
  } catch { warn('Diego onboarding pode já estar feito') }

  // ═════ ETAPA 10 · Seed demo data (channel_connections, surveys, etc) ═════
  header(10, 'Popular tabelas vivas (channel_connections, NPS, lost-found)')
  try {
    execSync('node scripts/seed-demo-data.mjs', { stdio: 'inherit', cwd: ROOT, timeout: 60000 })
    ok('Tabelas vivas populadas')
  } catch { warn('seed-demo-data falhou (verificar log)') }

  // ═════ ETAPA 11 · Bootstrap app_config ═════
  header(11, 'Configurar app_config (admin_emails)')
  try {
    const { error } = await sb.from('app_config').upsert({
      key: 'admin_emails',
      value: ['lucas@hotelcoach.dev', 'diego@menova.tech'],
      updated_at: new Date().toISOString(),
    }, { onConflict: 'key' })
    if (error) throw error
    ok('admin_emails configurado: lucas + diego')
  } catch (e: any) {
    warn(`app_config: ${e.message?.slice(0, 80) ?? e}`)
  }

  // ═════ ETAPA 12 · Validação final ═════
  header(12, 'Validar ambiente (diag:final + check-demo-data)')
  try {
    info('Rodando scripts/check-demo-data.mjs')
    execSync('node scripts/check-demo-data.mjs', { stdio: 'inherit', cwd: ROOT, timeout: 60000 })
    ok('Inventário de dados verde')
  } catch (e: any) {
    warn('Inventário detectou gaps — verificar log acima')
  }

  try {
    info('Rodando scripts/diagnostics/sprint-final-check.ts')
    execSync('npx tsx scripts/diagnostics/sprint-final-check.ts', { stdio: 'inherit', cwd: ROOT, timeout: 180000 })
    ok('Diagnóstico final 23/23 verde')
  } catch (e: any) {
    warn('Diagnóstico final detectou falhas — verificar log acima')
  }

  // ═════ RESUMO ═════
  console.log(`\n${C.bold}${C.green}╔════════════════════════════════════════════════════════╗`)
  console.log(`║   BOOTSTRAP CONCLUÍDO                                  ║`)
  console.log(`╚════════════════════════════════════════════════════════╝${C.reset}\n`)
  console.log(`  ${C.bold}Acessos:${C.reset}`)
  console.log(`    URL local:  http://localhost:3000`)
  console.log(`    URL prod:   (configurar Vercel)`)
  console.log(`    Login owner: lucas@hotelcoach.dev / (senha de MH_ADMIN_PASSWORD)`)
  console.log(`    Login sócio: diego@menova.tech / (senha de MH_PARTNER_PASSWORD)\n`)
  console.log(`  ${C.bold}Próximos passos:${C.reset}`)
  console.log(`    1. npm run dev                    # subir local`)
  console.log(`    2. npm run test:smoke:complete    # validar 14 camadas`)
  console.log(`    3. Vercel: criar project, setar env vars, deploy --prod\n`)
  console.log(`  ${C.dim}Se algo falhou: rode esse script de novo. É idempotente.${C.reset}\n`)
}

main().catch((e) => {
  console.error('\nFATAL:', e)
  process.exit(2)
})
