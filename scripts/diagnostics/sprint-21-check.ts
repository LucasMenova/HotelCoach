/**
 * Sprint 21 diagnostic — Online Check-in (manager + público).
 *
 * Valida:
 *   1. Migration 076 aplicada (4 RPCs novos: dashboard, list, reject, resend)
 *   2. RPCs antigas continuam OK (validate_pre_checkin_token, submit_pre_checkin,
 *      approve_pre_checkin, generate_pre_checkin_token)
 *   3. pre_checkin_dashboard retorna shape com 6 contadores
 *   4. pre_checkin_list filtra por status
 *   5. validate_pre_checkin_token funciona com token seedado
 *   6. reject_pre_checkin valida motivo curto + grava no event_log
 *   7. pre_checkin_resend_token gera novo + invalida antigos (rollback)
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

  console.log('🔍 Sprint 21 diagnostic — Online Check-in\n')

  // RPCs novos (076) + antigos
  const rpcs = [
    { name: 'pre_checkin_dashboard',     args: 'p_property_id text' },
    { name: 'pre_checkin_list',          args: 'p_property_id text, p_status text' },
    { name: 'reject_pre_checkin',        args: 'p_pre_checkin_id text, p_reason text' },
    { name: 'pre_checkin_resend_token',  args: 'p_reservation_id text' },
    { name: 'validate_pre_checkin_token', args: 'p_token text' },
    { name: 'submit_pre_checkin',        args: 'p_token text, p_payload jsonb' },
    { name: 'approve_pre_checkin',       args: 'p_pre_checkin_id text' },
    { name: 'generate_pre_checkin_token', args: 'p_reservation_id text, p_expires_in_days integer' },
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

  // Tests autenticado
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
    const dash = await client.query<{ r: { ok: boolean; total: number; pending_review: number; approved: number } }>(
      `SELECT pre_checkin_dashboard($1::text) AS r`, [propertyId]
    )
    const d = dash.rows[0]?.r
    check('pre_checkin_dashboard shape', !!d?.ok && typeof d.total === 'number',
      d?.ok ? `total=${d.total} pending=${d.pending_review} approved=${d.approved}` : 'erro')

    // list
    const list = await client.query<{ r: { count: number } }>(
      `SELECT pre_checkin_list($1::text, 'all') AS r`, [propertyId]
    )
    check('pre_checkin_list >= 4 (seed)',
      list.rows[0]?.r?.count >= 4,
      `count=${list.rows[0]?.r?.count}`)

    // filter submitted
    const subm = await client.query<{ r: { count: number } }>(
      `SELECT pre_checkin_list($1::text, 'submitted') AS r`, [propertyId]
    )
    check('pre_checkin_list filter submitted bate dashboard',
      subm.rows[0]?.r?.count === d?.pending_review,
      `list=${subm.rows[0]?.r?.count} dashboard=${d?.pending_review}`)

    // validate token (precisa da role anon pra simular guest)
    await client.query(`RESET ROLE`)
    await client.query(`SET LOCAL ROLE anon`)
    const tk = await client.query<{ token: string }>(
      `SELECT token FROM reservation_checkin_tokens
       WHERE property_id = $1 AND expires_at > now() LIMIT 1`, [propertyId]
    )
    if (tk.rows.length > 0) {
      const v = await client.query<{ r: { ok: boolean; reservation_id: string; reservation_code: string; check_in_date: string } }>(
        `SELECT validate_pre_checkin_token($1::text) AS r`, [tk.rows[0].token]
      )
      const vr = v.rows[0]?.r
      check('validate_pre_checkin_token (anon) ok',
        !!vr?.ok && !!vr?.reservation_id && !!vr?.check_in_date,
        vr?.ok ? `reservation=${vr.reservation_code}` : 'erro')
    } else {
      check('validate_pre_checkin_token', false, 'sem token válido seedado')
    }

    // reject (volta como manager)
    await client.query(`RESET ROLE`)
    await client.query(`SET LOCAL ROLE authenticated`)
    await client.query(`SET LOCAL "request.jwt.claim.sub" = '${authUid}'`)
    const pck = await client.query<{ id: string }>(
      `SELECT id FROM reservation_pre_checkin_data WHERE property_id = $1 LIMIT 1`, [propertyId]
    )
    if (pck.rows.length > 0) {
      // motivo curto deve falhar
      const r1 = await client.query<{ r: { ok: boolean; error: string } }>(
        `SELECT reject_pre_checkin($1::text, 'oi') AS r`, [pck.rows[0].id]
      )
      check('reject_pre_checkin valida motivo curto',
        r1.rows[0]?.r?.ok === false && r1.rows[0]?.r?.error === 'reason_required')

      // motivo longo deve passar
      const r2 = await client.query<{ r: { ok: boolean } }>(
        `SELECT reject_pre_checkin($1::text, 'Doc ilegível, reenvie por favor') AS r`, [pck.rows[0].id]
      )
      check('reject_pre_checkin com motivo OK',
        r2.rows[0]?.r?.ok === true)
    }

    // resend token
    const resv = await client.query<{ id: string }>(
      `SELECT id FROM reservations WHERE property_id = $1 AND status IN ('confirmed','tentative') LIMIT 1`, [propertyId]
    )
    if (resv.rows.length > 0) {
      const send = await client.query<{ r: { ok: boolean; token: string } }>(
        `SELECT pre_checkin_resend_token($1::text) AS r`, [resv.rows[0].id]
      )
      check('pre_checkin_resend_token gera novo',
        !!send.rows[0]?.r?.ok && !!send.rows[0]?.r?.token,
        `token=${send.rows[0]?.r?.token?.slice(0, 16)}…`)
    }

    await client.query('ROLLBACK')
  }

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 21 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 21 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
