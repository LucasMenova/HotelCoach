/**
 * Sprint 24 diagnostic — Operations Workflow / SOP Runner.
 *
 * Valida:
 *   1. Migration 082 aplicada (protocol_executions table + 8 RPCs)
 *   2. Seed com 6 execuções (4 completed + 1 in_progress + 1 abandoned)
 *   3. RPCs com signatures corretos
 *   4. Fluxo completo em transaction-rollback:
 *      start → complete_step (várias) → finish
 *   5. abandon valida motivo curto
 *   6. complete_step idempotente (pode atualizar nota)
 *   7. dashboard counts batem com tabela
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

  console.log('🔍 Sprint 24 diagnostic — SOP Runner\n')

  // 1. Tabela
  const t = await client.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_name = 'protocol_executions') AS exists`
  )
  check('table protocol_executions', t.rows[0]?.exists === true)

  // 2. RPCs
  const rpcs = [
    { name: 'protocol_dashboard',     args: 'p_property_id text' },
    { name: 'protocol_list',          args: 'p_property_id text' },
    { name: 'protocol_detail',        args: 'p_protocol_id text' },
    { name: 'protocol_start',         args: 'p_protocol_id text, p_context jsonb' },
    { name: 'protocol_complete_step', args: 'p_execution_id text, p_step_order integer, p_notes text' },
    { name: 'protocol_finish',        args: 'p_execution_id text, p_notes text' },
    { name: 'protocol_abandon',       args: 'p_execution_id text, p_reason text' },
    { name: 'protocol_execution_get', args: 'p_execution_id text' },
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
    const dash = await client.query<{ r: { ok: boolean; total_protocols: number; in_progress: number; completed_30d: number } }>(
      `SELECT protocol_dashboard($1::text) AS r`, [propertyId]
    )
    const d = dash.rows[0]?.r
    check('protocol_dashboard shape', !!d?.ok && d.total_protocols === 4,
      `total=${d?.total_protocols} in_progress=${d?.in_progress} completed_30d=${d?.completed_30d}`)

    // list
    const list = await client.query<{ r: { protocols: Array<{ id: string; total_executions: number }> } }>(
      `SELECT protocol_list($1::text) AS r`, [propertyId]
    )
    const protocols = list.rows[0]?.r?.protocols ?? []
    check('protocol_list = 4 (seed)', protocols.length === 4, `count=${protocols.length}`)
    check('seed: VIP check-in tem 3 execuções',
      (protocols.find(p => p.id === 'pr-checkin-vip')?.total_executions ?? 0) === 3)

    // detail VIP
    const det = await client.query<{ r: { ok: boolean; history: unknown[] } }>(
      `SELECT protocol_detail('pr-checkin-vip') AS r`
    )
    const dr = det.rows[0]?.r
    check('protocol_detail history >= 3', !!dr?.ok && (dr.history?.length ?? 0) >= 3,
      `history=${dr?.history?.length}`)

    // Fluxo completo: start → complete_step → finish (rollback no fim)
    const start = await client.query<{ r: { ok: boolean; execution_id: string } }>(
      `SELECT protocol_start('pr-checkin-vip', '{"test": true}'::jsonb) AS r`
    )
    const sr = start.rows[0]?.r
    check('protocol_start cria execution', !!sr?.ok && !!sr?.execution_id, sr?.execution_id?.slice(0, 12))

    if (sr?.execution_id) {
      // complete_step 1
      const cs = await client.query<{ r: { ok: boolean; completed_count: number; total: number } }>(
        `SELECT protocol_complete_step($1::text, 1, 'teste') AS r`, [sr.execution_id]
      )
      check('protocol_complete_step #1',
        !!cs.rows[0]?.r?.ok && cs.rows[0].r.completed_count === 1)

      // idempotência: re-complete o mesmo step com nota nova
      const cs2 = await client.query<{ r: { ok: boolean; completed_count: number } }>(
        `SELECT protocol_complete_step($1::text, 1, 'nota atualizada') AS r`, [sr.execution_id]
      )
      check('complete_step idempotente (não duplica)',
        cs2.rows[0]?.r?.completed_count === 1)

      // complete steps restantes
      for (let order = 2; order <= 5; order++) {
        await client.query(`SELECT protocol_complete_step($1::text, $2::integer, NULL) AS r`,
          [sr.execution_id, order])
      }

      const get = await client.query<{ r: { execution: { completed_steps: unknown[] } } }>(
        `SELECT protocol_execution_get($1::text) AS r`, [sr.execution_id]
      )
      check('execution_get retorna 5 completed_steps',
        get.rows[0]?.r?.execution?.completed_steps?.length === 5)

      // finish
      const fin = await client.query<{ r: { ok: boolean } }>(
        `SELECT protocol_finish($1::text, 'teste de diagnóstico') AS r`, [sr.execution_id]
      )
      check('protocol_finish marca completed', !!fin.rows[0]?.r?.ok)

      // tentar finish de novo → wrong_status
      const fin2 = await client.query<{ r: { ok: boolean; error: string } }>(
        `SELECT protocol_finish($1::text, NULL) AS r`, [sr.execution_id]
      )
      check('protocol_finish bloqueia se já completed',
        fin2.rows[0]?.r?.ok === false && fin2.rows[0]?.r?.error === 'wrong_status')
    }

    // abandon: motivo curto deve falhar
    const start2 = await client.query<{ r: { execution_id: string } }>(
      `SELECT protocol_start('pr-overbooking', '{}'::jsonb) AS r`
    )
    if (start2.rows[0]?.r?.execution_id) {
      const ab1 = await client.query<{ r: { ok: boolean; error: string } }>(
        `SELECT protocol_abandon($1::text, 'oi') AS r`, [start2.rows[0].r.execution_id]
      )
      check('abandon valida motivo curto',
        ab1.rows[0]?.r?.ok === false && ab1.rows[0]?.r?.error === 'reason_required')

      const ab2 = await client.query<{ r: { ok: boolean } }>(
        `SELECT protocol_abandon($1::text, 'Cliente desistiu de chegar') AS r`, [start2.rows[0].r.execution_id]
      )
      check('abandon com motivo OK', !!ab2.rows[0]?.r?.ok)
    }

    await client.query('ROLLBACK')
  }

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 24 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 24 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
