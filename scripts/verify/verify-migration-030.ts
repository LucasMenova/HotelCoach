/**
 * Mobius Hotel — verifica se a migration 030 está aplicada.
 *
 * Faz login como lucas@hotelcoach.dev (manager do hc-demo-01) e tenta
 * invocar cada uma das 5 RPCs com um id inexistente. Interpretação:
 *   - 42883 (undefined_function) → RPC não existe → migration não aplicada
 *   - 22023 (domain violation "not found") → RPC existe → migration aplicada
 *   - 42501 (permission denied) → existe mas grant errado
 *   - outro → existe, só resposta diferente
 *
 * Uso: npx tsx scripts/verify-migration-030.ts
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
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
if (!SUPABASE_URL || !ANON_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')
  process.exit(1)
}

const EMAIL = 'lucas@hotelcoach.dev'
const PASSWORD: string = process.env.MH_ADMIN_PASSWORD ?? ''
if (!PASSWORD) {
  console.error('Missing MH_ADMIN_PASSWORD')
  process.exit(1)
}
const FAKE_ID = 'nonexistent-reservation-for-verify'

type RpcSpec = {
  name: string
  args: Record<string, unknown>
}

const RPCS: RpcSpec[] = [
  { name: 'check_in_reservation',   args: { p_reservation_id: FAKE_ID } },
  { name: 'check_out_reservation',  args: { p_reservation_id: FAKE_ID } },
  { name: 'cancel_reservation',     args: { p_reservation_id: FAKE_ID, p_reason: 'verify' } },
  { name: 'mark_no_show',           args: { p_reservation_id: FAKE_ID } },
  { name: 'move_reservation_room',  args: { p_item_id: FAKE_ID, p_new_room_id: FAKE_ID } },
]

async function main() {
  console.log(`→ Verificando migration 030 em ${new URL(SUPABASE_URL!).hostname}\n`)

  const sb = createClient(SUPABASE_URL!, ANON_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  // 1. Login como manager
  const { error: loginErr } = await sb.auth.signInWithPassword({
    email: EMAIL, password: PASSWORD,
  })
  if (loginErr) {
    console.error(`✗ Login falhou: ${loginErr.message}`)
    console.error(`   Rode 'npx tsx scripts/seed-hotel-coach.ts' pra (re)criar o user.`)
    process.exit(1)
  }
  console.log(`✓ Logado como ${EMAIL}\n`)

  // 2. Chama cada RPC com id fake
  const results: { name: string; ok: boolean; detail: string }[] = []

  for (const rpc of RPCS) {
    const { error } = await sb.rpc(rpc.name, rpc.args)
    const code = (error as { code?: string } | null)?.code
    const msg = error?.message ?? ''

    let ok = false
    let detail = ''

    if (!error) {
      // RPC retornou sucesso pra id fake — improvável mas não é failure de existência
      ok = true
      detail = 'retornou sem erro (inesperado mas existe)'
    } else if (code === 'PGRST202' || code === '42883' || /function .* does not exist/i.test(msg)) {
      ok = false
      detail = 'NÃO existe (42883 / PGRST202)'
    } else if (code === '42501') {
      ok = false
      detail = 'existe mas sem GRANT pra authenticated (42501)'
    } else if (code === '22023' || /not found|must be member|Access denied/i.test(msg)) {
      ok = true
      detail = `existe (${code ?? 'rpc'}) — ${msg.slice(0, 50)}`
    } else {
      // Qualquer outro erro significa que a função executou e falhou por outra razão
      ok = true
      detail = `existe (${code ?? '?'}) — ${msg.slice(0, 50)}`
    }

    results.push({ name: rpc.name, ok, detail })
    console.log(`${ok ? '✓' : '✗'} ${rpc.name.padEnd(28)} ${detail}`)
  }

  const allOk = results.every(r => r.ok)
  console.log('')

  if (allOk) {
    console.log('═══════════════════════════════════════════════════════════════')
    console.log('  ✓ Migration 030 APLICADA')
    console.log('═══════════════════════════════════════════════════════════════')
    printRoteiroTeste()
    process.exit(0)
  } else {
    console.log('═══════════════════════════════════════════════════════════════')
    console.log('  ✗ Migration 030 NÃO aplicada ainda')
    console.log('═══════════════════════════════════════════════════════════════')
    console.log('  Aplica via dashboard:')
    console.log('  1. Supabase → SQL Editor → New query')
    console.log('  2. Cola supabase/migrations/030_pms_atomic_and_overbooking.sql')
    console.log('  3. Run → rerun este script\n')
    process.exit(1)
  }
}

function printRoteiroTeste() {
  console.log('  Roteiro de smoke test manual na UI')
  console.log('  ─────────────────────────────────────')
  console.log('  Login:  lucas@hotelcoach.dev / (MH_ADMIN_PASSWORD)')
  console.log('  URL:    http://localhost:3000/manager/reservations')
  console.log('')
  console.log('  ▶ TESTE 1 — Check-in')
  console.log('    HC0001 (confirmed, s/quarto) → atribui rm-104 → Check-in')
  console.log('    Esperado: status checked_in, rm-104 occupied, folio aberto')
  console.log('')
  console.log('  ▶ TESTE 2 — Overbooking bloqueado')
  console.log('    HC0007 (tentative) → atribuir rm-202')
  console.log('    rm-202 já tem HC0009 nas datas +5..+12.')
  console.log('    HC0007 é +6..+8 → sobrepõe → deve bloquear (toast 23P01)')
  console.log('')
  console.log('  ▶ TESTE 3 — No-show')
  console.log('    HC0008 (confirmed, check-in ontem, rm-204) → "Marcar no-show"')
  console.log('    Esperado: status no_show, rm-204 volta a available')
  console.log('')
  console.log('  ▶ TESTE 4 — Move room')
  console.log('    HC0003 (checked_in, rm-301) → "Mover quarto" → rm-102')
  console.log('    Esperado: rm-301 vira cleaning+dirty, rm-102 vira occupied')
  console.log('')
  console.log('  ▶ TESTE 5 — Check-out')
  console.log('    HC0002 (checked_in, 3 noites, diárias parcialmente postadas)')
  console.log('    → Post payment BRL 1650 → Check-out')
  console.log('    Esperado: diárias restantes postadas, folio settled, rm-201 cleaning+dirty')
  console.log('')
  console.log('  ▶ TESTE 6 — Cancel de tentative')
  console.log('    HC0007 (tentative) → "Cancelar"')
  console.log('    Esperado: status cancelled, folio voided')
}

main().catch(e => { console.error(e); process.exit(1) })
