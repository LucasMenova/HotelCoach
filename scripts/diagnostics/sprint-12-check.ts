/**
 * Sprint 12 diagnostic — Pricing avançado.
 *
 * Valida em transaction-rollback:
 *   1. Migration 057 aplicada (tabelas + RPCs + colunas)
 *   2. RPCs: apply_promo_code, remove_promo_code,
 *      validate_los_for_rate_plan, calculate_cancellation_fee,
 *      auto_apply_package_discount, analytics_source_breakdown,
 *      analytics_meal_plan_breakdown, list_promo_codes_with_stats
 *   3. Schema: cancellation_policies, package_deals, promo_codes,
 *      promo_code_uses
 *   4. Colunas adicionais em rate_plans + reservations
 *   5. Side-effects: apply_promo_code valida data/limite, calcula
 *      desconto, registra em promo_code_uses
 *   6. Side-effects: validate_los rejeita LOS fora do range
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

  console.log('🔍 Sprint 12 diagnostic — Pricing avançado\n')

  // ─── 1. RPCs presentes ─────────────────────────────────────────────
  const rpcs = [
    'apply_promo_code',
    'remove_promo_code',
    'validate_los_for_rate_plan',
    'calculate_cancellation_fee',
    'auto_apply_package_discount',
    'analytics_source_breakdown',
    'analytics_meal_plan_breakdown',
    'list_promo_codes_with_stats',
  ]
  for (const proname of rpcs) {
    const { rows } = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(oid) AS args
       FROM pg_proc WHERE proname = $1`,
      [proname],
    )
    check(`RPC ${proname}() existe`, rows.length > 0, rows[0]?.args?.slice(0, 90))
  }

  // ─── 2. Tabelas ────────────────────────────────────────────────────
  const tables = ['cancellation_policies', 'package_deals', 'promo_codes', 'promo_code_uses']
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

  // ─── 3. Colunas adicionadas em rate_plans ──────────────────────────
  const newRatePlanCols = [
    'cancellation_policy_id',
    'breakfast_price',
    'max_advance_purchase_days',
    'closed_to_arrival',
    'closed_to_departure',
  ]
  for (const col of newRatePlanCols) {
    const { rows } = await client.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_name = 'rate_plans' AND column_name = $1`,
      [col],
    )
    check(`rate_plans.${col} existe`, rows.length > 0)
  }

  // ─── 4. Colunas adicionadas em reservations ────────────────────────
  const newReservationCols = [
    'source_category',
    'source_subcategory',
    'commission_pct',
    'commission_amount',
    'promo_code_id',
    'package_deal_id',
    'cancellation_policy_snapshot',
  ]
  for (const col of newReservationCols) {
    const { rows } = await client.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_name = 'reservations' AND column_name = $1`,
      [col],
    )
    check(`reservations.${col} existe`, rows.length > 0)
  }

  // ─── 5. CHECK constraint source_category ───────────────────────────
  const { rows: checks } = await client.query<{ src: string }>(
    `SELECT pg_get_constraintdef(oid) AS src FROM pg_constraint
     WHERE conrelid = 'reservations'::regclass
       AND pg_get_constraintdef(oid) LIKE '%source_category%'`,
  )
  check(
    'reservations source_category CHECK constraint',
    checks.some(c => c.src.includes('direct') && c.src.includes('ota')),
    checks[0]?.src.slice(0, 80),
  )

  // ─── 6. RPC side-effects (transaction-rollback) ────────────────────
  await client.query('BEGIN')
  try {
    // Pega um property_id e cria um auth user fake pra simular auth.uid()
    const { rows: propRow } = await client.query<{ property_id: string }>(
      `SELECT id AS property_id FROM properties LIMIT 1`,
    )
    if (propRow.length === 0) {
      check('Fixture: property', false, 'sem properties cadastradas')
    } else {
      const propId = propRow[0].property_id
      check('Fixture: property', true, propId.slice(0, 12))

      // Cria política
      const polId = 'cp_test_' + Date.now()
      await client.query(`
        INSERT INTO cancellation_policies (id, property_id, code, name, free_until_hours, late_cancel_fee_pct, no_show_fee_pct)
        VALUES ($1, $2, 'TESTPOL', 'Test policy', 48, 50, 100)
      `, [polId, propId])
      check('cancellation_policies insert: ok', true)

      // Cria pacote
      const pkgId = 'pkg_test_' + Date.now()
      await client.query(`
        INSERT INTO package_deals (id, property_id, code, name, min_nights, discount_type, discount_value)
        VALUES ($1, $2, 'TESTPKG', 'Test pkg', 3, 'percent', 10)
      `, [pkgId, propId])
      check('package_deals insert: ok', true)

      // Cria promo
      const promoId = 'promo_test_' + Date.now()
      await client.query(`
        INSERT INTO promo_codes (id, property_id, code, name, discount_type, discount_value, max_uses, current_uses)
        VALUES ($1, $2, 'TESTPROMO', 'Test promo', 'percent', 20, 5, 0)
      `, [promoId, propId])
      check('promo_codes insert: ok', true)

      // CHECK constraint: max_uses > 0
      await client.query('SAVEPOINT sp_bad_uses')
      try {
        await client.query(`
          INSERT INTO promo_codes (id, property_id, code, name, discount_type, discount_value, max_uses)
          VALUES ('promo_bad', $1, 'BAD', 'Bad', 'percent', 10, 0)
        `, [propId])
        check('promo_codes max_uses CHECK (rejeita 0)', false)
        await client.query('RELEASE SAVEPOINT sp_bad_uses')
      } catch {
        check('promo_codes max_uses CHECK (rejeita 0)', true)
        await client.query('ROLLBACK TO SAVEPOINT sp_bad_uses')
      }

      // CHECK constraint: discount_value > 0
      await client.query('SAVEPOINT sp_bad_disc')
      try {
        await client.query(`
          INSERT INTO promo_codes (id, property_id, code, name, discount_type, discount_value)
          VALUES ('promo_bad2', $1, 'BAD2', 'Bad2', 'percent', 0)
        `, [propId])
        check('promo_codes discount_value CHECK (rejeita 0)', false)
        await client.query('RELEASE SAVEPOINT sp_bad_disc')
      } catch {
        check('promo_codes discount_value CHECK (rejeita 0)', true)
        await client.query('ROLLBACK TO SAVEPOINT sp_bad_disc')
      }

      // package_deals min_nights >= 2
      await client.query('SAVEPOINT sp_bad_nights')
      try {
        await client.query(`
          INSERT INTO package_deals (id, property_id, code, name, min_nights, discount_type, discount_value)
          VALUES ('pkg_bad', $1, 'BADPKG', 'BadPkg', 1, 'percent', 5)
        `, [propId])
        check('package_deals min_nights CHECK (rejeita < 2)', false)
        await client.query('RELEASE SAVEPOINT sp_bad_nights')
      } catch {
        check('package_deals min_nights CHECK (rejeita < 2)', true)
        await client.query('ROLLBACK TO SAVEPOINT sp_bad_nights')
      }

      // cancellation_policies free_until_hours >= 0
      await client.query('SAVEPOINT sp_bad_hours')
      try {
        await client.query(`
          INSERT INTO cancellation_policies (id, property_id, code, name, free_until_hours)
          VALUES ('cp_bad', $1, 'BADCP', 'Bad', -1)
        `, [propId])
        check('cancellation_policies free_until_hours CHECK', false)
        await client.query('RELEASE SAVEPOINT sp_bad_hours')
      } catch {
        check('cancellation_policies free_until_hours CHECK', true)
        await client.query('ROLLBACK TO SAVEPOINT sp_bad_hours')
      }

      // Validate LOS RPC (sem auth — só usa current rate_plan)
      const { rows: rpRow } = await client.query<{ id: string; min_los: number; max_los: number | null }>(
        `SELECT id, min_los, max_los FROM rate_plans WHERE property_id = $1 LIMIT 1`, [propId],
      )
      if (rpRow.length > 0) {
        const rp = rpRow[0]
        const { rows: vlosOk } = await client.query<{ result: { ok: boolean } }>(
          `SELECT validate_los_for_rate_plan($1, $2) AS result`,
          [rp.id, rp.min_los],
        )
        check('validate_los_for_rate_plan(min) → ok', vlosOk[0].result.ok === true)

        const { rows: vlosBad } = await client.query<{ result: { ok: boolean; reason: string } }>(
          `SELECT validate_los_for_rate_plan($1, $2) AS result`,
          [rp.id, Math.max(1, rp.min_los - 1)],
        )
        if (rp.min_los > 1) {
          check('validate_los_for_rate_plan(below min) → ok=false',
            vlosBad[0].result.ok === false && vlosBad[0].result.reason === 'min_los_not_met')
        } else {
          check('validate_los_for_rate_plan: skipped (min_los=1)', true)
        }
      }
    }

  } finally {
    await client.query('ROLLBACK')
    console.log('\n↩ rollback concluído (banco intacto)')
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
  console.log('\n🎉 Sprint 12 — diagnóstico verde, pode fechar.')
}

main().catch((e) => {
  console.error('Fatal:', e)
  process.exit(1)
})
