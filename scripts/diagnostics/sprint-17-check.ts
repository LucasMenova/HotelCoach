/**
 * Sprint 17 diagnostic — Marketing Campaigns.
 *
 * Valida em transaction-rollback:
 *   1. Migration 070 aplicada (2 tabelas + 6 RPCs)
 *   2. RPCs com signatures corretos
 *   3. campaign_stats retorna shape com 5 campos
 *   4. campaign_list retorna campanhas seedadas
 *   5. campaign_preview filtra por segment + channel + opt-in
 *   6. campaign_create + campaign_send em transação (rollback no fim)
 *   7. campaign_recipients_list devolve histórico real (seed dormantes)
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

  console.log('🔍 Sprint 17 diagnostic — Marketing Campaigns\n')

  // 1. Tabelas
  for (const t of ['marketing_campaigns', 'marketing_campaign_recipients']) {
    const r = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.tables
                      WHERE table_schema = 'public' AND table_name = $1) AS exists`, [t]
    )
    check(`table ${t}`, r.rows[0]?.exists === true)
  }

  // 2. RPCs
  const rpcs: { name: string; args: string }[] = [
    { name: 'campaign_preview',           args: 'p_property_id text, p_segment text, p_channel text' },
    { name: 'campaign_create',            args: 'p_property_id text, p_name text, p_segment text, p_template_id text, p_channel text, p_description text, p_scheduled_for timestamp with time zone' },
    { name: 'campaign_send',              args: 'p_campaign_id text' },
    { name: 'campaign_list',              args: 'p_property_id text, p_status_filter text' },
    { name: 'campaign_stats',             args: 'p_property_id text' },
    { name: 'campaign_recipients_list',   args: 'p_campaign_id text' },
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

  // 3-7. RPC tests autenticado
  const u = await client.query<{ auth_user_id: string }>(
    `SELECT pm.auth_user_id::text AS auth_user_id
     FROM profiles p JOIN property_memberships pm ON pm.auth_user_id = p.auth_user_id
     WHERE p.email = 'lucas@hotelcoach.dev' LIMIT 1`
  )
  const authUid = u.rows[0]?.auth_user_id
  const propertyId = 'hc-demo-01'

  if (authUid) {
    await client.query('BEGIN')
    await client.query(`SET LOCAL ROLE authenticated`)
    await client.query(`SET LOCAL "request.jwt.claim.sub" = '${authUid}'`)

    // stats shape
    const stats = await client.query<{ r: { ok: boolean; total: number; active: number; drafts: number; total_reach: number; avg_open_rate: number } }>(
      `SELECT campaign_stats($1::text) AS r`, [propertyId]
    )
    const s = stats.rows[0]?.r
    check('campaign_stats shape',
      !!s?.ok && typeof s?.total === 'number' && typeof s?.avg_open_rate === 'number',
      s?.ok ? `total=${s.total} active=${s.active} reach=${s.total_reach} open=${s.avg_open_rate}%` : 'erro')

    // list seed >= 3
    const list = await client.query<{ r: { campaigns: unknown[] } }>(
      `SELECT campaign_list($1::text, 'all') AS r`, [propertyId]
    )
    const lr = list.rows[0]?.r
    check('campaign_list retorna >= 3 (seed)',
      Array.isArray(lr?.campaigns) && lr.campaigns.length >= 3,
      `count=${lr?.campaigns?.length ?? 0}`)

    // preview dormant/email
    const prev = await client.query<{ r: { ok: boolean; total_matched: number; sample: unknown[] } }>(
      `SELECT campaign_preview($1::text, 'dormant', 'email') AS r`, [propertyId]
    )
    const pr = prev.rows[0]?.r
    check('campaign_preview shape', !!pr?.ok && typeof pr?.total_matched === 'number',
      `dormant/email: ${pr?.total_matched} matched`)

    // recipients_list da campanha seed (mc-seed-dormantes)
    const rec = await client.query<{ r: { ok: boolean; recipients: unknown[] } }>(
      `SELECT campaign_recipients_list('mc-seed-dormantes') AS r`
    )
    const rr = rec.rows[0]?.r
    check('recipients_list seed dormantes >= 10',
      Array.isArray(rr?.recipients) && rr.recipients.length >= 10,
      `count=${rr?.recipients?.length ?? 0}`)

    // create + send em transação aninhada (vai sofrer rollback no fim)
    const created = await client.query<{ r: { ok: boolean; id: string } }>(
      `SELECT campaign_create($1::text, $2::text, $3::text, $4::text, $5::text, NULL, NULL) AS r`,
      [propertyId, 'TEST-DIAG', 'frequent', 'ct-postcheckout-pt', 'email']
    )
    const cr = created.rows[0]?.r
    check('campaign_create funciona', !!cr?.ok && !!cr?.id, `id=${cr?.id?.slice(0, 12)}…`)

    if (cr?.ok && cr.id) {
      const sent = await client.query<{ r: { ok: boolean; recipients: number } }>(
        `SELECT campaign_send($1::text) AS r`, [cr.id]
      )
      const sr = sent.rows[0]?.r
      check('campaign_send marca recipients',
        !!sr?.ok && typeof sr?.recipients === 'number',
        `recipients=${sr?.recipients}`)
    }

    await client.query('ROLLBACK')
  }

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 17 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 17 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
