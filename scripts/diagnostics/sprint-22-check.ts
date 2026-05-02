/**
 * Sprint 22 diagnostic — Channel Manager.
 *
 * Valida:
 *   1. Migrations 078+079 aplicadas (6 RPCs novos)
 *   2. RPCs com signatures corretos
 *   3. channel_dashboard retorna shape com todos os contadores
 *   4. channel_list retorna >= 5 (4 seedados + 1 myallocator existente)
 *   5. Cada vendor seedado existe (booking_com, airbnb, expedia, decolar)
 *   6. channel_set_status muda status (em rollback)
 *   7. channel_sync_now insere log (em rollback)
 *   8. channel_detail traz mappings + sync_history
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

  console.log('🔍 Sprint 22 diagnostic — Channel Manager\n')

  // 1. RPCs
  const rpcs = [
    { name: 'channel_dashboard',  args: 'p_property_id text' },
    { name: 'channel_list',       args: 'p_property_id text' },
    { name: 'channel_detail',     args: 'p_connection_id text' },
    { name: 'channel_create',     args: 'p_property_id text, p_vendor text, p_display_name text, p_credentials jsonb' },
    { name: 'channel_set_status', args: 'p_connection_id text, p_status text' },
    { name: 'channel_sync_now',   args: 'p_connection_id text, p_kind text' },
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
      found ? (argsMatch ? '' : `args=${q.rows.map(x => x.args).join(' | ')}`) : 'não encontrada')
  }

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

    // dashboard
    const dash = await client.query<{ r: { ok: boolean; total_connections: number; active_connections: number; syncs_24h: number; errors_24h: number } }>(
      `SELECT channel_dashboard($1::text) AS r`, [propertyId]
    )
    const d = dash.rows[0]?.r
    check('channel_dashboard shape', !!d?.ok && typeof d.total_connections === 'number',
      d?.ok ? `total=${d.total_connections} active=${d.active_connections} syncs_24h=${d.syncs_24h} err_24h=${d.errors_24h}` : 'erro')

    // list
    const list = await client.query<{ r: { channels: Array<{ vendor: string; display_name: string; status: string }> } }>(
      `SELECT channel_list($1::text) AS r`, [propertyId]
    )
    const channels = list.rows[0]?.r?.channels ?? []
    check('channel_list >= 5', channels.length >= 5, `count=${channels.length}`)

    // vendors específicos
    for (const v of ['booking_com', 'airbnb', 'expedia', 'decolar']) {
      check(`vendor ${v} seedado`, channels.some(c => c.vendor === v))
    }

    // detail (pega booking)
    const conn = channels.find(c => c.vendor === 'booking_com')
    if (conn) {
      const det = await client.query<{ r: { ok: boolean; connection: unknown; mappings: unknown[]; sync_history: unknown[] } }>(
        `SELECT channel_detail('conn-seed-booking') AS r`
      )
      const det_r = det.rows[0]?.r
      check('channel_detail Booking shape',
        !!det_r?.ok && !!det_r?.connection && Array.isArray(det_r?.mappings) && Array.isArray(det_r?.sync_history),
        det_r?.ok ? `mappings=${det_r.mappings.length} history=${det_r.sync_history.length}` : 'erro')
    }

    // sync_now (rollback)
    const sync = await client.query<{ r: { ok: boolean; duration_ms: number } }>(
      `SELECT channel_sync_now('conn-seed-booking', 'rates_avail') AS r`
    )
    check('channel_sync_now insere log',
      !!sync.rows[0]?.r?.ok && typeof sync.rows[0]?.r?.duration_ms === 'number',
      `duration=${sync.rows[0]?.r?.duration_ms}ms`)

    // set_status (rollback)
    const setStatus = await client.query<{ r: { ok: boolean } }>(
      `SELECT channel_set_status('conn-seed-airbnb', 'paused') AS r`
    )
    check('channel_set_status pausa', !!setStatus.rows[0]?.r?.ok)

    // sync em canal pausado deve falhar
    const syncPaused = await client.query<{ r: { ok: boolean; error: string } }>(
      `SELECT channel_sync_now('conn-seed-airbnb', 'rates_avail') AS r`
    )
    check('channel_sync_now bloqueia se pausado',
      syncPaused.rows[0]?.r?.ok === false && syncPaused.rows[0]?.r?.error === 'not_connected')

    await client.query('ROLLBACK')
  }

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 22 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 22 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
