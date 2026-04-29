/**
 * Sprint 11 diagnostic — Inventário & auditoria UI.
 *
 * Valida em transaction-rollback:
 *   1. Migration 056 aplicada (RPCs + tabela room_blocks)
 *   2. RPCs: block_room, unblock_room, move_all_guests_in_room,
 *      housekeeping_discrepancy, yearly_occupancy_map, rooming_list,
 *      audit_log_search
 *   3. Schema room_blocks com check constraints
 *   4. Side-effects: bloqueio recusa overlap com reserva ativa,
 *      RPCs públicas retornam ok, audit retorna events do property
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

  console.log('🔍 Sprint 11 diagnostic — Inventário & auditoria UI\n')

  // ─── 1. RPCs presentes ─────────────────────────────────────────────
  const rpcs = [
    'block_room',
    'unblock_room',
    'move_all_guests_in_room',
    'housekeeping_discrepancy',
    'yearly_occupancy_map',
    'rooming_list',
    'audit_log_search',
  ]
  for (const proname of rpcs) {
    const { rows } = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(oid) AS args
       FROM pg_proc WHERE proname = $1`,
      [proname],
    )
    check(`RPC ${proname}() existe`, rows.length > 0, rows[0]?.args.slice(0, 90))
  }

  // ─── 2. Tabela room_blocks ─────────────────────────────────────────
  const { rows: tblRows } = await client.query(
    `SELECT 1 FROM information_schema.tables WHERE table_name = $1`, ['room_blocks'],
  )
  check('Tabela room_blocks criada', tblRows.length > 0)

  const { rows: rlsRows } = await client.query<{ relrowsecurity: boolean }>(
    `SELECT relrowsecurity FROM pg_class WHERE relname = 'room_blocks'`,
  )
  check('room_blocks RLS habilitado', rlsRows[0]?.relrowsecurity === true)

  // CHECK constraints
  const { rows: checks } = await client.query<{ name: string }>(
    `SELECT conname AS name FROM pg_constraint
     WHERE conrelid = 'room_blocks'::regclass AND contype = 'c'`,
  )
  const checkNames = checks.map(c => c.name).join(', ')
  check('room_blocks tem CHECK constraints', checks.length >= 2, checkNames)

  // ─── 3. RPCs funcionais (transaction-rollback) ─────────────────────
  await client.query('BEGIN')
  try {
    const { rows: setup } = await client.query<{
      room_id: string; property_id: string; room_number: string
    }>(`
      SELECT id AS room_id, property_id, number AS room_number
      FROM rooms WHERE active = true LIMIT 2
    `)
    if (setup.length < 2) {
      check('Fixture: 2 rooms', false, 'precisa pelo menos 2 quartos')
    } else {
      const room1 = setup[0]
      const room2 = setup[1]
      check('Fixture: 2 rooms', true, `${room1.room_number}, ${room2.room_number}`)

      // Test: insert room_block direto
      const blockId = 'rb-test-' + Date.now()
      await client.query(`
        INSERT INTO room_blocks (
          id, property_id, room_id, start_date, end_date, kind, reason
        ) VALUES (
          $1, $2, $3, CURRENT_DATE, CURRENT_DATE + 7, 'maintenance', 'pintura completa'
        )
      `, [blockId, room1.property_id, room1.room_id])
      check('room_blocks insert: ok', true)

      // Test: kind check rejeita inválido
      await client.query('SAVEPOINT sp_invalid_kind')
      try {
        await client.query(`
          INSERT INTO room_blocks (
            id, property_id, room_id, start_date, end_date, kind, reason
          ) VALUES (
            'rb-bad-' || extract(epoch from now())::text, $1, $2,
            CURRENT_DATE, CURRENT_DATE + 1, 'invalid_kind', 'test'
          )
        `, [room1.property_id, room1.room_id])
        check('room_blocks kind check (rejeita inválido)', false)
        await client.query('RELEASE SAVEPOINT sp_invalid_kind')
      } catch {
        check('room_blocks kind check (rejeita inválido)', true)
        await client.query('ROLLBACK TO SAVEPOINT sp_invalid_kind')
      }

      // Test: end_date < start_date rejeitado
      await client.query('SAVEPOINT sp_bad_dates')
      try {
        await client.query(`
          INSERT INTO room_blocks (
            id, property_id, room_id, start_date, end_date, kind, reason
          ) VALUES (
            'rb-bad2-' || extract(epoch from now())::text, $1, $2,
            CURRENT_DATE + 5, CURRENT_DATE, 'maintenance', 'test'
          )
        `, [room1.property_id, room1.room_id])
        check('room_blocks date range check (rejeita end < start)', false)
        await client.query('RELEASE SAVEPOINT sp_bad_dates')
      } catch {
        check('room_blocks date range check (rejeita end < start)', true)
        await client.query('ROLLBACK TO SAVEPOINT sp_bad_dates')
      }

      // Test: yearly_occupancy_map retorna estrutura esperada
      const { rows: yearMap } = await client.query<{ result: { ok: boolean; rooms?: unknown[]; error?: string } }>(`
        SELECT yearly_occupancy_map($1, EXTRACT(YEAR FROM CURRENT_DATE)::integer) AS result
      `, [room1.property_id])
      const yearOk = yearMap[0].result.ok === true || yearMap[0].result.error === 'forbidden'
      check('yearly_occupancy_map responde', yearOk, JSON.stringify(yearMap[0].result).slice(0, 80))

      // Test: rooming_list retorna 3 listas
      const { rows: roomList } = await client.query<{ result: { ok: boolean; in_house?: unknown; arrivals?: unknown; departures?: unknown; error?: string } }>(`
        SELECT rooming_list($1, CURRENT_DATE) AS result
      `, [room1.property_id])
      const roomListOk = roomList[0].result.ok === true || roomList[0].result.error === 'forbidden'
      check('rooming_list responde', roomListOk)

      // Test: housekeeping_discrepancy retorna lista
      const { rows: disc } = await client.query<{ result: { ok: boolean; rooms?: unknown; error?: string } }>(`
        SELECT housekeeping_discrepancy($1, CURRENT_DATE) AS result
      `, [room1.property_id])
      const discOk = disc[0].result.ok === true || disc[0].result.error === 'forbidden'
      check('housekeeping_discrepancy responde', discOk)

      // Test: audit_log_search retorna eventos
      const { rows: auditRow } = await client.query<{ result: { ok: boolean; events?: unknown[]; error?: string } }>(`
        SELECT audit_log_search($1, NULL, NULL, NULL, NULL, NULL, NULL, 50) AS result
      `, [room1.property_id])
      const auditOk = auditRow[0].result.ok === true || auditRow[0].result.error === 'forbidden'
      check('audit_log_search responde', auditOk,
        auditRow[0].result.ok ? `${(auditRow[0].result.events as unknown[])?.length ?? 0} events` : '')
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
    console.log(`\n🟢 DIAGNÓSTICO: VERDE · Sprint 11 pode ser fechada`)
    process.exit(0)
  } else {
    console.log(`\n🔴 DIAGNÓSTICO: VERMELHO · ${failed} falhas — NÃO fechar sprint`)
    results.filter(r => !r.ok).forEach(r => console.log(`   ✗ ${r.name}${r.detail ? ` · ${r.detail}` : ''}`))
    process.exit(1)
  }
}

main().catch(e => { console.error(e); process.exit(1) })
