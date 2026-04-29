/**
 * Sprint 10 diagnostic — Compliance BR + hóspede-facing.
 *
 * Valida em transaction-rollback:
 *   1. Migration 055 aplicada (RPCs + tabelas)
 *   2. Tabelas: checkin_tokens, pre_checkin_data, post_stay_surveys,
 *      communications, communication_templates, government_submissions
 *   3. RPCs: generate/validate/submit/approve_pre_checkin + survey RPCs +
 *      record_communication
 *   4. Side-effects: tokens únicos, NPS check (0-10), constraints validados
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

  console.log('🔍 Sprint 10 diagnostic — Compliance BR + hóspede-facing\n')

  // ─── 1. RPCs presentes ─────────────────────────────────────────────
  const rpcs = [
    'generate_pre_checkin_token',
    'validate_pre_checkin_token',
    'submit_pre_checkin',
    'approve_pre_checkin',
    'generate_post_stay_survey',
    'validate_survey_token',
    'submit_post_stay_survey',
    'record_communication',
  ]
  for (const proname of rpcs) {
    const { rows } = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(oid) AS args
       FROM pg_proc WHERE proname = $1`,
      [proname],
    )
    check(`RPC ${proname}() existe`, rows.length > 0, rows[0]?.args.slice(0, 90))
  }

  // ─── 2. Tabelas novas ──────────────────────────────────────────────
  const tables = [
    'reservation_checkin_tokens',
    'reservation_pre_checkin_data',
    'reservation_post_stay_surveys',
    'reservation_communications',
    'communication_templates',
    'government_submissions',
  ]
  for (const tname of tables) {
    const { rows } = await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = $1`, [tname],
    )
    check(`Tabela ${tname} criada`, rows.length > 0)
  }

  // ─── 3. RLS ativo ─────────────────────────────────────────────────
  for (const tname of tables) {
    const { rows } = await client.query<{ relrowsecurity: boolean }>(
      `SELECT relrowsecurity FROM pg_class WHERE relname = $1`, [tname],
    )
    check(`${tname} tem RLS`, rows[0]?.relrowsecurity === true)
  }

  // ─── 4. RPC anon GRANT ────────────────────────────────────────────
  // validate_pre_checkin_token + submit_pre_checkin + validate_survey_token
  // + submit_post_stay_survey precisam ser executáveis por anon
  for (const proname of ['validate_pre_checkin_token', 'submit_pre_checkin',
                         'validate_survey_token', 'submit_post_stay_survey']) {
    const { rows } = await client.query<{ has_priv: boolean }>(
      `SELECT has_function_privilege('anon', oid, 'EXECUTE') AS has_priv
       FROM pg_proc WHERE proname = $1 LIMIT 1`,
      [proname],
    )
    check(`${proname} acessível pra anon`, rows[0]?.has_priv === true)
  }

  // ─── 5. RPCs funcionais (transaction-rollback) ─────────────────────
  await client.query('BEGIN')
  try {
    const { rows: setup } = await client.query<{ id: string; property_id: string }>(`
      SELECT id, property_id FROM reservations LIMIT 1
    `)
    if (setup.length === 0) {
      check('Fixture: reservation', false, 'sem reserva no banco')
    } else {
      const { id: reservation_id, property_id } = setup[0]
      check('Fixture: reservation', true, `res ${reservation_id}`)

      // Test: insert checkin token + pre_checkin_data direto
      const token = 'tk-test-' + Date.now()
      await client.query(`
        INSERT INTO reservation_checkin_tokens (
          token, reservation_id, property_id, expires_at
        ) VALUES (
          $1, $2, $3, now() + interval '7 days'
        )
      `, [token, reservation_id, property_id])
      check('reservation_checkin_tokens insert: ok', true)

      // Test: NPS constraint (0-10)
      const surveyId = 'sv-test-' + Date.now()
      const surveyToken = 'svt-' + Date.now()
      await client.query(`
        INSERT INTO reservation_post_stay_surveys (
          id, reservation_id, property_id, token, expires_at
        ) VALUES ($1, $2, $3, $4, now() + interval '30 days')
      `, [surveyId, reservation_id, property_id, surveyToken])

      // NPS válido
      await client.query(
        `UPDATE reservation_post_stay_surveys SET nps_score = 9 WHERE id = $1`, [surveyId],
      )
      check('post_stay_surveys NPS valid (9): ok', true)

      // NPS inválido (rejeita)
      await client.query('SAVEPOINT sp_invalid_nps')
      try {
        await client.query(
          `UPDATE reservation_post_stay_surveys SET nps_score = 11 WHERE id = $1`, [surveyId],
        )
        check('post_stay_surveys NPS check (rejeita 11)', false)
        await client.query('RELEASE SAVEPOINT sp_invalid_nps')
      } catch {
        check('post_stay_surveys NPS check (rejeita 11)', true)
        await client.query('ROLLBACK TO SAVEPOINT sp_invalid_nps')
      }

      // Test: communication record
      await client.query(`
        INSERT INTO reservation_communications (
          id, property_id, reservation_id, kind, channel, recipient, content, status
        ) VALUES (
          $1, $2, $3, 'pre_checkin_link', 'whatsapp', '+5511999999999', 'test msg', 'sent'
        )
      `, ['comm-test-' + Date.now(), property_id, reservation_id])
      check('reservation_communications insert: ok', true)

      // Test: kind check constraint
      await client.query('SAVEPOINT sp_invalid_kind')
      try {
        await client.query(`
          INSERT INTO reservation_communications (
            id, property_id, reservation_id, kind, channel, recipient, content
          ) VALUES (
            'comm-bad-' || extract(epoch from now())::text, $1, $2, 'invalid_kind', 'whatsapp', 'x', 'x'
          )
        `, [property_id, reservation_id])
        check('communications kind check (rejeita inválido)', false)
        await client.query('RELEASE SAVEPOINT sp_invalid_kind')
      } catch {
        check('communications kind check (rejeita inválido)', true)
        await client.query('ROLLBACK TO SAVEPOINT sp_invalid_kind')
      }

      // Test: government_submissions insert
      await client.query(`
        INSERT INTO government_submissions (
          id, property_id, kind, payload, status
        ) VALUES (
          $1, $2, 'fnrh', '{"test": true}'::jsonb, 'queued'
        )
      `, ['gov-test-' + Date.now(), property_id])
      check('government_submissions insert: ok', true)

      // Test: validate_pre_checkin_token via SQL puro (anon role)
      // Sem auth context o RPC SECURITY DEFINER ainda funciona — usa
      // o owner. Mas o SELECT só funciona se o token existe.
      const { rows: validateRow } = await client.query<{ result: { ok: boolean; error?: string } }>(`
        SELECT validate_pre_checkin_token($1) AS result
      `, [token])
      const validateOk = validateRow[0].result.ok === true
      check('validate_pre_checkin_token responde ok', validateOk, JSON.stringify(validateRow[0].result).slice(0, 90))
    }

    await client.query('ROLLBACK')
    check('Transação revertida (nada persistido)', true)
  } catch (e) {
    await client.query('ROLLBACK')
    const msg = e instanceof Error ? e.message : String(e)
    check('RPC tests', false, msg.slice(0, 200))
  }

  await client.end()

  // ─── Resumo ────────────────────────────────────────────────────────
  const passed = results.filter(r => r.ok).length
  const failed = results.filter(r => !r.ok).length
  console.log(`\n─────────────────────`)
  console.log(`Total: ${passed}/${results.length} passaram`)
  if (failed === 0) {
    console.log(`\n🟢 DIAGNÓSTICO: VERDE · Sprint 10 pode ser fechada`)
    process.exit(0)
  } else {
    console.log(`\n🔴 DIAGNÓSTICO: VERMELHO · ${failed} falhas — NÃO fechar sprint`)
    results.filter(r => !r.ok).forEach(r => console.log(`   ✗ ${r.name}${r.detail ? ` · ${r.detail}` : ''}`))
    process.exit(1)
  }
}

main().catch(e => { console.error(e); process.exit(1) })
