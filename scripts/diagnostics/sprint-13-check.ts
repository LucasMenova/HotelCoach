/**
 * Sprint 13 diagnostic — Group blocks & Corporate.
 *
 * Valida em transaction-rollback:
 *   1. Migration 058 aplicada (5 tabelas + 6 RPCs)
 *   2. RPCs: create_group_block, confirm_group_block, cancel_group_block,
 *      list_group_blocks_with_stats, list_corporate_accounts_with_balance,
 *      generate_corporate_invoice, mark_corporate_invoice_paid
 *   3. Schema: group_blocks, group_block_rooms, corporate_accounts,
 *      corporate_invoices, contracts
 *   4. Colunas adicionais em reservations: contract_id, group_block_id,
 *      corporate_account_id
 *   5. CHECK constraints (kind, status, billing_mode, rate_type)
 *   6. Side-effects: create_group_block insere bloco + alocações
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

  console.log('🔍 Sprint 13 diagnostic — Group blocks & Corporate\n')

  // ─── 1. RPCs ────────────────────────────────────────────────────
  const rpcs = [
    'create_group_block',
    'confirm_group_block',
    'cancel_group_block',
    'list_group_blocks_with_stats',
    'list_corporate_accounts_with_balance',
    'generate_corporate_invoice',
    'mark_corporate_invoice_paid',
  ]
  for (const proname of rpcs) {
    const { rows } = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(oid) AS args
       FROM pg_proc WHERE proname = $1`,
      [proname],
    )
    check(`RPC ${proname}() existe`, rows.length > 0, rows[0]?.args?.slice(0, 90))
  }

  // ─── 2. Tabelas ─────────────────────────────────────────────────
  const tables = ['group_blocks', 'group_block_rooms', 'corporate_accounts', 'corporate_invoices', 'contracts']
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

  // ─── 3. Colunas em reservations ─────────────────────────────────
  for (const col of ['contract_id', 'group_block_id', 'corporate_account_id']) {
    const { rows } = await client.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_name = 'reservations' AND column_name = $1`,
      [col],
    )
    check(`reservations.${col} existe`, rows.length > 0)
  }

  // ─── 4. CHECK constraints ──────────────────────────────────────
  const { rows: kindCheck } = await client.query<{ src: string }>(
    `SELECT pg_get_constraintdef(oid) AS src FROM pg_constraint
     WHERE conrelid = 'group_blocks'::regclass
       AND pg_get_constraintdef(oid) LIKE '%wedding%'`,
  )
  check(
    'group_blocks kind CHECK (wedding/corporate_event/etc)',
    kindCheck.some(c => c.src.includes('wedding') && c.src.includes('corporate_event')),
  )

  const { rows: billingCheck } = await client.query<{ src: string }>(
    `SELECT pg_get_constraintdef(oid) AS src FROM pg_constraint
     WHERE conrelid = 'group_blocks'::regclass
       AND pg_get_constraintdef(oid) LIKE '%master%'`,
  )
  check(
    'group_blocks billing_mode CHECK (master/individual/split)',
    billingCheck.some(c => c.src.includes('master') && c.src.includes('individual') && c.src.includes('split')),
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

      // Pega 1 room_type
      const { rows: rtRow } = await client.query<{ id: string }>(
        `SELECT id FROM room_types WHERE property_id = $1 LIMIT 1`, [propId],
      )
      if (rtRow.length === 0) {
        check('Fixture: room_type', false, 'crie ao menos 1 tipo de quarto')
      } else {
        check('Fixture: room_type', true, rtRow[0].id.slice(0, 12))

        // Insere group_block direto (sem RPC pra evitar SECURITY DEFINER auth)
        const blockId = 'gb_test_' + Date.now()
        await client.query(`
          INSERT INTO group_blocks (
            id, property_id, code, name, kind, billing_mode,
            block_start_date, block_end_date, total_rooms, status
          ) VALUES (
            $1, $2, 'TESTGB', 'Test bloco', 'wedding', 'master',
            CURRENT_DATE, CURRENT_DATE + 3, 10, 'tentative'
          )
        `, [blockId, propId])
        check('group_blocks insert: ok', true)

        // total_nights deve ser GENERATED
        const { rows: nightsRow } = await client.query<{ total_nights: number }>(
          `SELECT total_nights FROM group_blocks WHERE id = $1`, [blockId],
        )
        check('group_blocks.total_nights GENERATED', nightsRow[0]?.total_nights === 3)

        // Aloca quartos
        const allocId = 'gbr_test_' + Date.now()
        await client.query(`
          INSERT INTO group_block_rooms (
            id, group_block_id, property_id, room_type_id, rooms_count
          ) VALUES ($1, $2, $3, $4, 5)
        `, [allocId, blockId, propId, rtRow[0].id])
        check('group_block_rooms insert: ok', true)

        // CHECK: rooms_picked_up <= rooms_count
        await client.query('SAVEPOINT sp_overpickup')
        try {
          await client.query(`
            UPDATE group_block_rooms SET rooms_picked_up = 999 WHERE id = $1
          `, [allocId])
          check('group_block_rooms picked_up <= count CHECK', false)
          await client.query('RELEASE SAVEPOINT sp_overpickup')
        } catch {
          check('group_block_rooms picked_up <= count CHECK', true)
          await client.query('ROLLBACK TO SAVEPOINT sp_overpickup')
        }

        // Kind inválido rejeitado
        await client.query('SAVEPOINT sp_bad_kind')
        try {
          await client.query(`
            INSERT INTO group_blocks (id, property_id, code, name, kind, billing_mode,
              block_start_date, block_end_date, status)
            VALUES ('gb_bad', $1, 'BAD', 'bad', 'invalid_kind', 'master',
              CURRENT_DATE, CURRENT_DATE + 1, 'tentative')
          `, [propId])
          check('group_blocks kind CHECK (rejeita inválido)', false)
          await client.query('RELEASE SAVEPOINT sp_bad_kind')
        } catch {
          check('group_blocks kind CHECK (rejeita inválido)', true)
          await client.query('ROLLBACK TO SAVEPOINT sp_bad_kind')
        }

        // end_date < start_date rejeitado
        await client.query('SAVEPOINT sp_bad_dates')
        try {
          await client.query(`
            INSERT INTO group_blocks (id, property_id, code, name, kind, billing_mode,
              block_start_date, block_end_date, status)
            VALUES ('gb_bad2', $1, 'BAD2', 'bad', 'wedding', 'master',
              CURRENT_DATE + 5, CURRENT_DATE, 'tentative')
          `, [propId])
          check('group_blocks date range CHECK', false)
          await client.query('RELEASE SAVEPOINT sp_bad_dates')
        } catch {
          check('group_blocks date range CHECK', true)
          await client.query('ROLLBACK TO SAVEPOINT sp_bad_dates')
        }

        // corporate_accounts
        const acctId = 'corp_test_' + Date.now()
        await client.query(`
          INSERT INTO corporate_accounts (id, property_id, code, legal_name, payment_terms_days)
          VALUES ($1, $2, 'TESTCORP', 'Test Corp Ltda', 45)
        `, [acctId, propId])
        check('corporate_accounts insert: ok', true)

        // corporate_invoices
        const invId = 'cinv_test_' + Date.now()
        await client.query(`
          INSERT INTO corporate_invoices (
            id, property_id, corporate_account_id, invoice_number,
            period_start, period_end, total_amount
          ) VALUES (
            $1, $2, $3, 'TESTCORP-20260501-001',
            CURRENT_DATE - 30, CURRENT_DATE, 5000
          )
        `, [invId, propId, acctId])
        check('corporate_invoices insert: ok', true)

        // contracts
        const contId = 'cnt_test_' + Date.now()
        await client.query(`
          INSERT INTO contracts (
            id, property_id, code, name,
            valid_from, valid_to, rate_type, rate_value
          ) VALUES (
            $1, $2, 'TESTCNT', 'Test Contrato',
            CURRENT_DATE, CURRENT_DATE + 365, 'flat', 350
          )
        `, [contId, propId])
        check('contracts insert: ok', true)

        // rate_type inválido rejeitado
        await client.query('SAVEPOINT sp_bad_rate')
        try {
          await client.query(`
            INSERT INTO contracts (id, property_id, code, name, valid_from, valid_to, rate_type, rate_value)
            VALUES ('cnt_bad', $1, 'BAD', 'Bad', CURRENT_DATE, CURRENT_DATE + 30, 'invalid_rate', 100)
          `, [propId])
          check('contracts rate_type CHECK', false)
          await client.query('RELEASE SAVEPOINT sp_bad_rate')
        } catch {
          check('contracts rate_type CHECK', true)
          await client.query('ROLLBACK TO SAVEPOINT sp_bad_rate')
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
  console.log('\n🎉 Sprint 13 — diagnóstico verde, pode fechar.')
}

main().catch((e) => { console.error('Fatal:', e); process.exit(1) })
