/**
 * Sprint 16 diagnostic — Guest CRM.
 *
 * Valida:
 *   1. Migration 067 aplicada (loyalty_tier column + 4 RPCs)
 *   2. RPCs com signatures corretos
 *   3. guest_crm_segments retorna shape esperado (ok + 6 contadores)
 *   4. guest_crm_search retorna lista classificada por segmento
 *   5. guest_crm_detail retorna stats + history + next_reservation
 *   6. guest_set_loyalty_tier altera tier em transaction-rollback
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'

try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (!m) continue
    if (!process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch {}

const CONN = process.env.DATABASE_URL
if (!CONN) { console.error('DATABASE_URL missing'); process.exit(1) }

type CheckResult = { name: string; ok: boolean; detail?: string }
const results: CheckResult[] = []
function check(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, detail })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` · ${detail}` : ''}`)
}

async function main() {
  const { Client } = await import('pg')
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  await client.connect()

  console.log('🔍 Sprint 16 diagnostic — Guest CRM\n')

  // ─── 1. loyalty_tier column ──────────────────────────────────
  {
    const c = await client.query<{ data_type: string }>(
      `SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'hotel_guests' AND column_name = 'loyalty_tier'`
    )
    check('column hotel_guests.loyalty_tier', c.rows[0]?.data_type === 'text',
      c.rows[0]?.data_type ?? 'não encontrada')
  }

  // ─── 2. RPCs ────────────────────────────────────────────────
  const rpcs: { name: string; args: string }[] = [
    { name: 'guest_crm_segments',     args: 'p_property_id text' },
    { name: 'guest_crm_search',       args: 'p_property_id text, p_query text, p_segment text' },
    { name: 'guest_crm_detail',       args: 'p_property_id text, p_guest_id text' },
    { name: 'guest_set_loyalty_tier', args: 'p_property_id text, p_guest_id text, p_tier text' },
  ]
  for (const r of rpcs) {
    const q = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(p.oid) AS args
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [r.name]
    )
    const found = q.rows.length > 0
    const argsMatch = found && q.rows.some(row => row.args === r.args)
    check(`RPC ${r.name}`, found && argsMatch,
      found ? (argsMatch ? r.args : `args=${q.rows.map(x => x.args).join(' | ')}`) : 'não encontrada')
  }

  // ─── 3-5. RPCs como Lucas autenticado ───────────────────────
  const u = await client.query<{ auth_user_id: string }>(
    `SELECT pm.auth_user_id::text AS auth_user_id
     FROM profiles p JOIN property_memberships pm ON pm.auth_user_id = p.auth_user_id
     WHERE p.email = 'lucas@hotelcoach.dev' LIMIT 1`
  )
  const authUid = u.rows[0]?.auth_user_id
  const propertyId = 'hc-demo-01'

  if (!authUid) {
    check('Lucas auth_user_id', false, 'não encontrado')
  } else {
    await client.query('BEGIN')
    await client.query(`SET LOCAL ROLE authenticated`)
    await client.query(`SET LOCAL "request.jwt.claim.sub" = '${authUid}'`)

    // segments
    const seg = await client.query<{ r: { ok: boolean; total: number; vips: number; new: number; frequent: number; dormant: number; birthday_this_month: number } }>(
      `SELECT guest_crm_segments($1::text) AS r`, [propertyId]
    )
    const s = seg.rows[0]?.r
    check('guest_crm_segments shape', !!s?.ok &&
      typeof s?.total === 'number' && typeof s?.vips === 'number',
      s?.ok ? `total=${s.total} vips=${s.vips} freq=${s.frequent} dorm=${s.dormant} new=${s.new}` : 'erro')

    // search all
    const search = await client.query<{ r: { ok: boolean; guests: unknown[]; count: number } }>(
      `SELECT guest_crm_search($1::text, NULL, 'all') AS r`, [propertyId]
    )
    const sr = search.rows[0]?.r
    check('guest_crm_search "all"', !!sr?.ok && Array.isArray(sr?.guests),
      sr?.ok ? `count=${sr.count}` : 'erro')

    // search VIP only
    const vipSearch = await client.query<{ r: { count: number } }>(
      `SELECT guest_crm_search($1::text, NULL, 'vip') AS r`, [propertyId]
    )
    const vr = vipSearch.rows[0]?.r
    check('guest_crm_search "vip" filtra', vr?.count === s?.vips,
      `vip_search=${vr?.count} vs vip_segment=${s?.vips}`)

    // detail
    if (sr?.guests && sr.guests.length > 0) {
      const firstGuest = sr.guests[0] as { id: string; full_name: string }
      const det = await client.query<{ r: { ok: boolean; guest: unknown; stats: unknown; history: unknown[] } }>(
        `SELECT guest_crm_detail($1::text, $2::text) AS r`, [propertyId, firstGuest.id]
      )
      const d = det.rows[0]?.r
      check('guest_crm_detail shape', !!d?.ok && !!d?.guest && !!d?.stats && Array.isArray(d?.history),
        d?.ok ? `${firstGuest.full_name} · history=${d.history.length}` : 'erro')

      // tier change in transaction
      const tier = await client.query<{ r: { ok: boolean; tier: string } }>(
        `SELECT guest_set_loyalty_tier($1::text, $2::text, 'gold') AS r`,
        [propertyId, firstGuest.id]
      )
      check('guest_set_loyalty_tier aplica gold',
        !!tier.rows[0]?.r?.ok && tier.rows[0]?.r?.tier === 'gold',
        `result=${JSON.stringify(tier.rows[0]?.r)}`)
    }

    await client.query('ROLLBACK')
  }

  // ─── Veredito ────────────────────────────────────────────────
  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 16 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 16 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
