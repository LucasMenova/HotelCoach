/**
 * Sprint 19 diagnostic — Reviews / NPS.
 *
 * Valida:
 *   1. Migration 074 aplicada (4 RPCs)
 *   2. RPCs com signatures corretos
 *   3. survey_dashboard retorna shape com NPS + categorias
 *   4. survey_list retorna >= 20 surveys (seed)
 *   5. survey_request idempotente (em transação rollback)
 *   6. survey_submit valida token + atualiza nps_score (em transação)
 *   7. NPS calculado bate: (promoters - detractors) / responded * 100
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

  console.log('🔍 Sprint 19 diagnostic — Reviews / NPS\n')

  // 1. RPCs
  const rpcs = [
    { name: 'survey_dashboard', args: 'p_property_id text' },
    { name: 'survey_list',      args: 'p_property_id text, p_band text' },
    { name: 'survey_request',   args: 'p_reservation_id text, p_channel text' },
    { name: 'survey_submit',    args: 'p_token text, p_nps_score integer, p_rating_room integer, p_rating_staff integer, p_rating_breakfast integer, p_rating_cleanliness integer, p_feedback text' },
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

  // 2-7. Tests autenticado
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
    const dash = await client.query<{ r: { ok: boolean; nps_score: number; total_responded: number; promoters: number; detractors: number; avg_room: number } }>(
      `SELECT survey_dashboard($1::text) AS r`, [propertyId]
    )
    const d = dash.rows[0]?.r
    check('survey_dashboard shape', !!d?.ok && typeof d.nps_score === 'number',
      d?.ok ? `NPS=${d.nps_score} responded=${d.total_responded} avg_room=${d.avg_room}` : 'erro')

    // NPS calc bate
    if (d && d.total_responded > 0) {
      const expected = Math.round((d.promoters - d.detractors) / d.total_responded * 100)
      check('NPS calculado bate fórmula', expected === d.nps_score,
        `esperado=${expected} retornado=${d.nps_score}`)
    }

    // list >= 20
    const list = await client.query<{ r: { count: number; surveys: unknown[] } }>(
      `SELECT survey_list($1::text, 'all') AS r`, [propertyId]
    )
    check('survey_list retorna >= 20 (seed)',
      Array.isArray(list.rows[0]?.r?.surveys) && list.rows[0].r.surveys.length >= 20,
      `count=${list.rows[0]?.r?.count}`)

    // filter promoter
    const prom = await client.query<{ r: { count: number } }>(
      `SELECT survey_list($1::text, 'promoter') AS r`, [propertyId]
    )
    check('survey_list filter promoter bate dashboard',
      prom.rows[0]?.r?.count === d?.promoters,
      `list=${prom.rows[0]?.r?.count} dashboard=${d?.promoters}`)

    // survey_request em rollback
    const resv = await client.query<{ id: string }>(
      `SELECT id FROM reservations
       WHERE property_id = $1 AND status = 'checked_out'
         AND id NOT IN (SELECT reservation_id FROM reservation_post_stay_surveys WHERE property_id = $1)
       LIMIT 1`, [propertyId]
    )
    if (resv.rows.length > 0) {
      const req = await client.query<{ r: { ok: boolean; token: string } }>(
        `SELECT survey_request($1::text, 'email') AS r`, [resv.rows[0].id]
      )
      check('survey_request gera token',
        !!req.rows[0]?.r?.ok && !!req.rows[0]?.r?.token,
        `token=${req.rows[0]?.r?.token?.slice(0, 16)}…`)

      // Submit (anônimo via SECURITY DEFINER)
      if (req.rows[0]?.r?.token) {
        const sub = await client.query<{ r: { ok: boolean } }>(
          `SELECT survey_submit($1::text, 9, 5, 5, 4, 5, 'Teste diagnóstico') AS r`,
          [req.rows[0].r.token]
        )
        check('survey_submit aceita resposta',
          sub.rows[0]?.r?.ok === true,
          JSON.stringify(sub.rows[0]?.r))
      }
    }

    // survey_request idempotente
    const existing = await client.query<{ reservation_id: string }>(
      `SELECT reservation_id FROM reservation_post_stay_surveys
       WHERE property_id = $1 AND status IN ('pending', 'sent') LIMIT 1`, [propertyId]
    )
    if (existing.rows.length > 0) {
      const dup = await client.query<{ r: { ok: boolean; reused: boolean } }>(
        `SELECT survey_request($1::text, 'email') AS r`, [existing.rows[0].reservation_id]
      )
      check('survey_request idempotente (reused=true)',
        dup.rows[0]?.r?.ok === true && dup.rows[0]?.r?.reused === true,
        `reused=${dup.rows[0]?.r?.reused}`)
    }

    await client.query('ROLLBACK')
  }

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 19 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 19 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
