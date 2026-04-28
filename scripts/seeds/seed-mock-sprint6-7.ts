/**
 * Mock data Sprint 6 + 7 — popula:
 *   · 3 contas city_ledger (1 agência, 1 corporate, 1 evento)
 *   · 1 cashier_session histórica (fechada com pequena diferença)
 *   · gera tasks de housekeeping pro dia (via RPC)
 *   · roda preview night audit (sem persistir — Lucas que confirma)
 *
 * Idempotente — usa ON CONFLICT pra não duplicar.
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

async function main() {
  const { Client } = await import('pg')
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  await client.connect()
  console.log('→ Seeding Sprint 6+7 mock data')

  try {
    // Pega o primeiro property_id ativo
    const { rows: props } = await client.query<{ id: string }>(
      `SELECT id FROM properties LIMIT 1`,
    )
    if (props.length === 0) { console.error('No properties'); return }
    const propertyId = props[0].id
    console.log(`  property: ${propertyId}`)

    // ─── 1. City ledger accounts ──────────────────────────────────
    const accounts = [
      {
        id: 'cla-mock-agencia-1',
        kind: 'agency',
        name: 'Agência Mar & Sol',
        legal_name: 'MAR E SOL TURISMO LTDA',
        document: '12.345.678/0001-90',
        email: 'financeiro@maresol.com.br',
        terms: 30,
        limit: 50000,
        balance: 8420.50,
      },
      {
        id: 'cla-mock-empresa-1',
        kind: 'company',
        name: 'TechCorp BR',
        legal_name: 'TECHCORP BRASIL TECNOLOGIA SA',
        document: '98.765.432/0001-10',
        email: 'contas@techcorp.com.br',
        terms: 45,
        limit: 30000,
        balance: 12650.00,
      },
      {
        id: 'cla-mock-evento-1',
        kind: 'corporate_event',
        name: 'Evento Anual VendaTotal 2026',
        legal_name: 'VENDATOTAL EVENTOS LTDA',
        document: '11.222.333/0001-44',
        email: 'eventos@vendatotal.com',
        terms: 15,
        limit: 0,
        balance: 0,
      },
    ]

    for (const a of accounts) {
      await client.query(
        `INSERT INTO city_ledger_accounts (
          id, property_id, account_kind, name, legal_name, document_country,
          document_type, document_number, email, payment_terms_days, credit_limit,
          current_balance, status
        ) VALUES ($1, $2, $3, $4, $5, 'BR', 'cnpj', $6, $7, $8, $9, $10, 'active')
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          current_balance = EXCLUDED.current_balance,
          updated_at = now()`,
        [a.id, propertyId, a.kind, a.name, a.legal_name, a.document, a.email, a.terms, a.limit, a.balance],
      )

      // Lança itens histórico pra cada (apenas se balance > 0)
      if (a.balance > 0) {
        await client.query(
          `INSERT INTO city_ledger_items (
            id, account_id, property_id, source_kind, description,
            amount, due_date, posted_at
          ) VALUES ($1, $2, $3, 'manual_charge', $4, $5,
                    CURRENT_DATE + ($6 || ' days')::interval, now() - interval '5 days')
          ON CONFLICT (id) DO NOTHING`,
          [
            a.id + '-charge-1',
            a.id,
            propertyId,
            'Hospedagem grupo · 5 quartos · 2 noites',
            a.balance,
            a.terms,
          ],
        )
      }
    }
    console.log(`  ✓ ${accounts.length} city ledger accounts`)

    // ─── 2. Cashier session histórica (fechada) ───────────────────
    const { rows: profiles } = await client.query<{ id: string }>(
      `SELECT id FROM profiles WHERE property_id = $1 AND active = true LIMIT 1`,
      [propertyId],
    )
    if (profiles.length > 0) {
      const profileId = profiles[0].id
      const totalsJson = JSON.stringify({
        cash: { amount: 1250, count: 8 },
        pix: { amount: 3200, count: 12 },
        card_credit: { amount: 1800, count: 6 },
      })
      await client.query(
        `INSERT INTO cashier_sessions (
          id, property_id, opened_by, opened_at, opening_amount,
          closed_by, closed_at, expected_amount, counted_amount, difference,
          status, totals, item_count, closing_notes
        ) VALUES (
          'cs-mock-1', $1, $2,
          now() - interval '1 day' - interval '8 hours', 200,
          $2, now() - interval '1 day', 6450, 6435, -15,
          'closed', $3::jsonb, 26, 'Pequena diferença em troco — investigar amanhã.'
        )
        ON CONFLICT (id) DO NOTHING`,
        [propertyId, profileId, totalsJson],
      )
      console.log('  ✓ 1 cashier session histórica')
    }

    // ─── 3. Housekeeping tasks ────────────────────────────────────
    const { rows: hkResult } = await client.query<{ result: { ok: boolean; created: number; skipped: number } }>(
      `SELECT generate_daily_housekeeping_tasks($1, CURRENT_DATE) AS result`,
      [propertyId],
    )
    const hk = hkResult[0]?.result
    console.log(`  ✓ housekeeping_tasks: created=${hk?.created ?? 0} skipped=${hk?.skipped ?? 0}`)

    // Atribui algumas a profiles e marca uma como done
    if (profiles.length > 0) {
      const profileId = profiles[0].id
      const { rows: tasks } = await client.query<{ id: string }>(
        `SELECT id FROM housekeeping_tasks
         WHERE property_id = $1 AND scheduled_for = CURRENT_DATE AND assigned_to IS NULL
         ORDER BY priority DESC LIMIT 3`,
        [propertyId],
      )
      for (const t of tasks) {
        await client.query(
          `UPDATE housekeeping_tasks SET assigned_to = $1, updated_at = now() WHERE id = $2`,
          [profileId, t.id],
        )
      }
      if (tasks.length > 0) {
        await client.query(
          `UPDATE housekeeping_tasks SET status='done', completed_at=now(),
                  actual_minutes=$1, updated_at=now() WHERE id = $2`,
          [Math.floor(20 + Math.random() * 30), tasks[0].id],
        )
      }
      console.log(`  ✓ atribuídas ${tasks.length} tasks (1 marcada done)`)
    }

    // ─── 4. Night audit histórico (ontem) ──────────────────────────
    await client.query(
      `INSERT INTO night_audits (
        id, property_id, audit_date, total_rooms, rooms_occupied,
        rooms_arrival, rooms_departure, rooms_in_house, rooms_no_show,
        occupancy_pct, adr, revpar, total_revenue, total_payments, ar_balance,
        pending_folios, pending_charges_total, rooms_dirty, rooms_out_of_service,
        summary, notes, status
      )
      SELECT
        'audit-mock-yesterday', $1, CURRENT_DATE - 1,
        COUNT(*), 8, 3, 4, 5, 0,
        25.5, 480.00, 122.40, 3840.00, 3650.00, 8420.50,
        2, 580.00, 4, 1, '{}'::jsonb,
        'Auditoria normal. 1 quarto out of service (manutenção AC #305).',
        'closed'
      FROM rooms WHERE property_id = $1 AND active = true
      ON CONFLICT (property_id, audit_date) DO NOTHING`,
      [propertyId],
    )
    console.log('  ✓ 1 night_audit histórico (ontem)')

    console.log('\n✓ Sprint 6+7 mock data seeded')
  } catch (err) {
    console.error('✗ Seed failed:', err)
    process.exitCode = 1
  } finally {
    await client.end()
  }
}

main().catch(e => { console.error(e); process.exit(1) })
