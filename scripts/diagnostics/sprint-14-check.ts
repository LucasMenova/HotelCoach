/**
 * Sprint 14 diagnostic — Housekeeping operations.
 *
 * Valida em transaction-rollback:
 *   1. Migration 060 aplicada (3 tabelas + 8 RPCs)
 *   2. RPCs: assign_housekeeping_task, start_housekeeping_task,
 *      complete_housekeeping_task (com novos params), housekeeping_kanban_view,
 *      claim_lost_item, dispose_lost_item, advance_laundry_status
 *   3. Schema: lost_and_found, laundry_orders, laundry_items
 *   4. Colunas adicionais em housekeeping_tasks: photos_before/after,
 *      checklist_execution_id
 *   5. CHECK constraints (category, status, kind)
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

  console.log('🔍 Sprint 14 diagnostic — Housekeeping operations\n')

  // ─── 1. RPCs ────────────────────────────────────────────────────
  const rpcs = [
    { name: 'assign_housekeeping_task', expectedArgs: 'p_task_id text, p_staff_id text' },
    { name: 'start_housekeeping_task', expectedArgs: 'p_task_id text, p_photos_before text[]' },
    { name: 'complete_housekeeping_task', expectedArgs: 'p_task_id text, p_photos_after text[], p_notes text' },
    { name: 'housekeeping_kanban_view', expectedArgs: 'p_property_id text, p_date date' },
    { name: 'claim_lost_item', expectedArgs: 'p_item_id text, p_claimed_by_name text, p_claimed_by_document text, p_notes text' },
    { name: 'dispose_lost_item', expectedArgs: 'p_item_id text, p_disposition text, p_reason text' },
    { name: 'advance_laundry_status', expectedArgs: 'p_order_id text, p_new_status text' },
  ]
  for (const rpc of rpcs) {
    const { rows } = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(oid) AS args
       FROM pg_proc WHERE proname = $1`,
      [rpc.name],
    )
    const found = rows.length > 0
    const argsMatch = rows[0]?.args === rpc.expectedArgs
    check(`RPC ${rpc.name}() existe`, found, rows[0]?.args?.slice(0, 80))
    if (found && !argsMatch) {
      check(`  └ args expected`, false, `expected: ${rpc.expectedArgs}`)
    }
  }

  // ─── 2. Tabelas ─────────────────────────────────────────────────
  const tables = ['lost_and_found', 'laundry_orders', 'laundry_items']
  for (const tbl of tables) {
    const { rows } = await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = $1`,
      [tbl],
    )
    check(`Tabela ${tbl} criada`, rows.length > 0)

    const { rows: rls } = await client.query<{ relrowsecurity: boolean }>(
      `SELECT relrowsecurity FROM pg_class WHERE relname = $1`,
      [tbl],
    )
    check(`${tbl} RLS habilitado`, rls[0]?.relrowsecurity === true)
  }

  // ─── 3. Colunas em housekeeping_tasks ──────────────────────────
  for (const col of ['photos_before', 'photos_after', 'checklist_execution_id']) {
    const { rows } = await client.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_name = 'housekeeping_tasks' AND column_name = $1`,
      [col],
    )
    check(`housekeeping_tasks.${col} existe`, rows.length > 0)
  }

  // ─── 4. CHECK constraints ──────────────────────────────────────
  const { rows: catCheck } = await client.query<{ src: string }>(
    `SELECT pg_get_constraintdef(oid) AS src FROM pg_constraint
     WHERE conrelid = 'lost_and_found'::regclass
       AND pg_get_constraintdef(oid) LIKE '%electronics%'`,
  )
  check(
    'lost_and_found category CHECK (document/electronics/jewelry/etc)',
    catCheck.some(c => c.src.includes('electronics') && c.src.includes('jewelry') && c.src.includes('document')),
  )

  const { rows: statusCheck } = await client.query<{ src: string }>(
    `SELECT pg_get_constraintdef(oid) AS src FROM pg_constraint
     WHERE conrelid = 'laundry_orders'::regclass
       AND pg_get_constraintdef(oid) LIKE '%washing%'`,
  )
  check(
    'laundry_orders status CHECK (queued/collected/washing/drying/folded/delivered)',
    statusCheck.some(c => c.src.includes('washing') && c.src.includes('drying') && c.src.includes('folded')),
  )

  // ─── 5. Side-effects (transaction-rollback) ─────────────────────
  await client.query('BEGIN')
  try {
    const { rows: propRow } = await client.query<{ property_id: string }>(
      `SELECT id AS property_id FROM properties LIMIT 1`,
    )
    if (propRow.length === 0) {
      check('Fixture: property', false, 'sem properties')
    } else {
      const propId = propRow[0].property_id
      check('Fixture: property', true, propId.slice(0, 12))

      const { rows: roomRow } = await client.query<{ id: string }>(
        `SELECT id FROM rooms WHERE property_id = $1 LIMIT 1`, [propId],
      )
      if (roomRow.length === 0) {
        check('Fixture: room', false, 'crie ao menos 1 quarto')
      } else {
        const roomId = roomRow[0].id

        // lost_and_found
        const itemId = 'lf_test_' + Date.now()
        await client.query(`
          INSERT INTO lost_and_found (id, property_id, found_at_room_id,
            category, description, status)
          VALUES ($1, $2, $3, 'electronics', 'iPhone 14 azul', 'found')
        `, [itemId, propId, roomId])
        check('lost_and_found insert: ok', true)

        // CHECK invalid category
        await client.query('SAVEPOINT sp_bad_cat')
        try {
          await client.query(`
            INSERT INTO lost_and_found (id, property_id, category, description)
            VALUES ('lf_bad', $1, 'invalid_cat', 'test')
          `, [propId])
          check('lost_and_found category CHECK', false)
          await client.query('RELEASE SAVEPOINT sp_bad_cat')
        } catch {
          check('lost_and_found category CHECK (rejeita inválido)', true)
          await client.query('ROLLBACK TO SAVEPOINT sp_bad_cat')
        }

        // laundry_orders
        const orderId = 'lo_test_' + Date.now()
        await client.query(`
          INSERT INTO laundry_orders (id, property_id, kind, room_id,
            laundry_vendor, status, total_pieces, total_amount)
          VALUES ($1, $2, 'guest', $3, 'in_house', 'queued', 5, 50)
        `, [orderId, propId, roomId])
        check('laundry_orders insert: ok', true)

        // laundry_items
        const lineId = 'li_test_' + Date.now()
        await client.query(`
          INSERT INTO laundry_items (id, laundry_order_id, property_id,
            description, quantity, unit_price, total_price)
          VALUES ($1, $2, $3, 'camiseta', 3, 10, 30)
        `, [lineId, orderId, propId])
        check('laundry_items insert: ok', true)

        // CHECK quantity > 0
        await client.query('SAVEPOINT sp_bad_qty')
        try {
          await client.query(`
            INSERT INTO laundry_items (id, laundry_order_id, property_id, description, quantity)
            VALUES ('li_bad', $1, $2, 'bad', 0)
          `, [orderId, propId])
          check('laundry_items quantity CHECK', false)
          await client.query('RELEASE SAVEPOINT sp_bad_qty')
        } catch {
          check('laundry_items quantity CHECK (rejeita 0)', true)
          await client.query('ROLLBACK TO SAVEPOINT sp_bad_qty')
        }

        // laundry status invalid
        await client.query('SAVEPOINT sp_bad_status')
        try {
          await client.query(`
            INSERT INTO laundry_orders (id, property_id, kind, status)
            VALUES ('lo_bad', $1, 'guest', 'invalid_status')
          `, [propId])
          check('laundry_orders status CHECK', false)
          await client.query('RELEASE SAVEPOINT sp_bad_status')
        } catch {
          check('laundry_orders status CHECK (rejeita inválido)', true)
          await client.query('ROLLBACK TO SAVEPOINT sp_bad_status')
        }
      }
    }
  } finally {
    await client.query('ROLLBACK')
    console.log('\n↩ rollback concluído')
  }

  await client.end()

  console.log('\n────────────────────────────────────────')
  const passed = results.filter(r => r.ok).length
  const failed = results.filter(r => !r.ok).length
  console.log(`✓ ${passed} passed · ✗ ${failed} failed · ${results.length} total`)
  if (failed > 0) {
    console.log('\nFailures:')
    results.filter(r => !r.ok).forEach(r => console.log(`  ✗ ${r.name}${r.detail ? ` · ${r.detail}` : ''}`))
    process.exit(1)
  }
  console.log('\n🎉 Sprint 14 — diagnóstico verde, pode fechar.')
}

main().catch((e) => { console.error('Fatal:', e); process.exit(1) })
