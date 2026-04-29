/**
 * Sprint 9 diagnostic — Reservation power-tools.
 *
 * Valida em transaction-rollback (não persiste):
 *   1. Migrations 054 aplicada
 *   2. Schema: hotel_guests classification + reservations confidential_rate
 *      + reservation_waitlist + reservation_attachments
 *   3. RPCs: guest_history_summary + waitlist_add/remove/promote
 *   4. Side-effects: tags como array, flags persistem, waitlist constraints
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

  console.log('🔍 Sprint 9 diagnostic — Reservation power-tools\n')

  // ─── 1. RPCs presentes ─────────────────────────────────────────────
  const rpcs = [
    'guest_history_summary',
    'waitlist_add',
    'waitlist_remove',
    'waitlist_promote',
  ]
  for (const proname of rpcs) {
    const { rows } = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(oid) AS args
       FROM pg_proc WHERE proname = $1`,
      [proname],
    )
    check(`RPC ${proname}() existe`, rows.length > 0, rows[0]?.args.slice(0, 90))
  }

  // ─── 2. Colunas novas ──────────────────────────────────────────────
  const cols = [
    ['hotel_guests', 'guest_category'],
    ['hotel_guests', 'is_habitue'],
    ['hotel_guests', 'habitue_since'],
    ['hotel_guests', 'habitue_notes'],
    ['hotel_guests', 'is_incognito'],
    ['hotel_guests', 'tags'],
    ['hotel_guests', 'photo_url'],
    ['hotel_guests', 'profession'],
    ['reservations', 'confidential_rate'],
    ['reservations', 'rate_owner'],
  ]
  for (const [table, col] of cols) {
    const { rows } = await client.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_name = $1 AND column_name = $2`,
      [table, col],
    )
    check(`Coluna ${table}.${col} presente`, rows.length > 0)
  }

  // ─── 3. Tabelas novas ──────────────────────────────────────────────
  const tables = ['reservation_waitlist', 'reservation_attachments']
  for (const tname of tables) {
    const { rows } = await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = $1`, [tname],
    )
    check(`Tabela ${tname} criada`, rows.length > 0)
  }

  // ─── 4. RPCs funcionais (transaction-rollback) ─────────────────────
  await client.query('BEGIN')
  try {
    // Pega property + guest pra teste
    const { rows: setup } = await client.query<{ guest_id: string; property_id: string }>(`
      SELECT id AS guest_id, property_id FROM hotel_guests LIMIT 1
    `)
    if (setup.length === 0) {
      check('Fixture: hotel_guests', false, 'sem hóspede no banco')
    } else {
      const { guest_id, property_id } = setup[0]
      check('Fixture: hotel_guests + property', true, `guest ${guest_id}`)

      // Test: update classification (direto SQL pra simular sem auth context)
      await client.query(`
        UPDATE hotel_guests
        SET is_habitue = true,
            habitue_notes = 'test classification — auto gen',
            habitue_since = now(),
            is_incognito = true,
            guest_category = 'corporate',
            tags = ARRAY['test_tag', 'lua_de_mel']::text[]
        WHERE id = $1
      `, [guest_id])

      const { rows: guestCheck } = await client.query<{
        is_habitue: boolean; is_incognito: boolean;
        guest_category: string; tags: string[]; habitue_notes: string;
      }>(`
        SELECT is_habitue, is_incognito, guest_category, tags, habitue_notes
        FROM hotel_guests WHERE id = $1
      `, [guest_id])

      check('hotel_guests classification: flags persistem',
        guestCheck[0].is_habitue === true && guestCheck[0].is_incognito === true)
      check('hotel_guests classification: categoria + notas',
        guestCheck[0].guest_category === 'corporate' && guestCheck[0].habitue_notes === 'test classification — auto gen')
      check('hotel_guests tags: array de strings',
        Array.isArray(guestCheck[0].tags) && guestCheck[0].tags.length === 2)

      // Test: confidential rate em reservation
      const { rows: resSetup } = await client.query<{ id: string }>(`
        SELECT id FROM reservations WHERE property_id = $1 LIMIT 1
      `, [property_id])
      if (resSetup.length > 0) {
        await client.query(`
          UPDATE reservations
          SET confidential_rate = true, rate_owner = 'CVC'
          WHERE id = $1
        `, [resSetup[0].id])
        const { rows: confCheck } = await client.query<{ confidential_rate: boolean; rate_owner: string }>(
          `SELECT confidential_rate, rate_owner FROM reservations WHERE id = $1`,
          [resSetup[0].id],
        )
        check('reservations confidential_rate: persiste',
          confCheck[0].confidential_rate === true && confCheck[0].rate_owner === 'CVC')
      }

      // Test: waitlist_add via INSERT direto (RPC requer auth.uid)
      const wlId = 'wl-test-' + Date.now()
      await client.query(`
        INSERT INTO reservation_waitlist (
          id, property_id, contact_name, check_in_date, check_out_date,
          adults, children, priority, source_channel
        ) VALUES (
          $1, $2, 'TEST CONTACT', CURRENT_DATE + 1, CURRENT_DATE + 3,
          2, 0, 'normal', 'phone'
        )
      `, [wlId, property_id])

      const { rows: wlCheck } = await client.query<{ status: string; priority: string }>(
        `SELECT status, priority FROM reservation_waitlist WHERE id = $1`, [wlId],
      )
      check('reservation_waitlist insert: default status=waiting',
        wlCheck[0].status === 'waiting' && wlCheck[0].priority === 'normal')

      // Test: status check constraint — usa SAVEPOINT pra não abortar
      // a transação principal quando o constraint dispara
      await client.query('SAVEPOINT sp_invalid_status')
      try {
        await client.query(
          `UPDATE reservation_waitlist SET status = 'invalid_status' WHERE id = $1`, [wlId],
        )
        check('reservation_waitlist status check: rejeita inválido', false, 'aceitou status inválido')
        await client.query('RELEASE SAVEPOINT sp_invalid_status')
      } catch {
        check('reservation_waitlist status check: rejeita inválido', true)
        await client.query('ROLLBACK TO SAVEPOINT sp_invalid_status')
      }

      // Test: status valid transitions
      await client.query(
        `UPDATE reservation_waitlist SET status = 'cancelled' WHERE id = $1`, [wlId],
      )
      check('reservation_waitlist status valid: cancelled', true)

      // Test: guest_history_summary direta — sem auth context retorna forbidden, OK
      const { rows: hist } = await client.query<{ result: { ok: boolean; error?: string } }>(`
        SELECT guest_history_summary($1) AS result
      `, [guest_id])
      const histOk = hist[0].result.ok === true || hist[0].result.error === 'forbidden'
      check('guest_history_summary responde', histOk, JSON.stringify(hist[0].result).slice(0, 90))

      // Test: reservation_attachments insert
      await client.query(`
        INSERT INTO reservation_attachments (
          id, property_id, reservation_id, kind, storage_path, file_name
        ) VALUES (
          $1, $2, $3, 'document', 'test/path.pdf', 'test.pdf'
        )
      `, ['att-test-' + Date.now(), property_id, resSetup[0].id])
      check('reservation_attachments insert: ok', true)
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
    console.log(`\n🟢 DIAGNÓSTICO: VERDE · Sprint 9 pode ser fechada`)
    process.exit(0)
  } else {
    console.log(`\n🔴 DIAGNÓSTICO: VERMELHO · ${failed} falhas — NÃO fechar sprint`)
    results.filter(r => !r.ok).forEach(r => console.log(`   ✗ ${r.name}${r.detail ? ` · ${r.detail}` : ''}`))
    process.exit(1)
  }
}

main().catch(e => { console.error(e); process.exit(1) })
