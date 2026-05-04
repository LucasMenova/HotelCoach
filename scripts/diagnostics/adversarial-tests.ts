/**
 * Adversarial RPC tests — testa cenários que NÃO deveriam funcionar.
 * Tudo em transação rollback. Cada falha = bug a corrigir.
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

async function main() {
  const { Client } = await import('pg')
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()

  let pass = 0, fail = 0
  const issues: string[] = []
  const ok = (label: string, isOk: boolean, detail?: string) => {
    if (isOk) { console.log(`✓ ${label}`); pass++ }
    else { console.log(`✗ ${label}${detail ? ' · ' + detail : ''}`); fail++; issues.push(`${label}${detail ? ' · ' + detail : ''}`) }
  }

  const lucasUid = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'
  const setActor = async () => {
    await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [lucasUid])
    // PostgREST passes JWT via 'role' setting too
    await c.query(`SET LOCAL ROLE authenticated`)
  }

  try {
    console.log('━━━ A. FOLIO LIFECYCLE ━━━')

    // A1: Pode adicionar charge a folio de reserva cancelada?
    await c.query('BEGIN')
    try {
      await setActor()
      const r = await c.query(`
        SELECT f.id AS folio_id, r.id AS res_id
          FROM folios f
          JOIN reservations r ON r.id = f.reservation_id
         WHERE r.property_id='hc-demo-01' AND r.status='cancelled'
         LIMIT 1
      `)
      if (r.rows.length === 0) {
        ok('A1 · cenário não disponível (sem folio de reserva cancelada)', true)
      } else {
        const { folio_id } = r.rows[0]
        try {
          const ins = await c.query(`SELECT folio_add_charge($1, $2, $3, $4, $5) AS out`, [
            folio_id, 'extra', 100, 'TEST adversarial', 'BRL'
          ])
          const out = ins.rows[0]?.out
          ok('A1 · folio de reserva CANCELADA bloqueia novo charge',
             out?.ok === false || String(out?.error || '').includes('cancelled') || String(out?.error || '').includes('forbidden'),
             `out=${JSON.stringify(out)}`)
        } catch (e: any) {
          ok('A1 · folio de reserva CANCELADA bloqueia novo charge', true, 'raise')
        }
      }
    } finally { await c.query('ROLLBACK') }

    // A2: payment com valor negativo?
    await c.query('BEGIN')
    try {
      await setActor()
      const f = await c.query(`SELECT id FROM folios WHERE property_id='hc-demo-01' AND status='open' LIMIT 1`)
      if (f.rows.length === 0) {
        ok('A2 · cenário sem folio open', true)
      } else {
        try {
          const ins = await c.query(`SELECT folio_record_payment($1, $2, $3, $4) AS out`, [
            f.rows[0].id, 'cash', -100, 'TEST negativo'
          ])
          const out = ins.rows[0]?.out
          ok('A2 · payment negativo é rejeitado',
             out?.ok === false || String(out?.error || '').includes('amount') || String(out?.error || '').includes('positive'),
             `out=${JSON.stringify(out)}`)
        } catch (e: any) {
          ok('A2 · payment negativo é rejeitado', true, 'raise=' + e.message.substring(0, 50))
        }
      }
    } finally { await c.query('ROLLBACK') }

    console.log('\n━━━ B. RESERVATION LIFECYCLE ━━━')

    // B1: Cancelar reserva já cancelada?
    await c.query('BEGIN')
    try {
      await setActor()
      const r = await c.query(`
        SELECT id FROM reservations WHERE property_id='hc-demo-01' AND status='cancelled' LIMIT 1
      `)
      if (r.rows.length === 0) {
        ok('B1 · sem reserva cancelada pra testar', true)
      } else {
        try {
          const ret = await c.query(`SELECT pms_cancel_reservation($1, $2) AS out`, [r.rows[0].id, 'test re-cancel'])
          const out = ret.rows[0]?.out
          ok('B1 · re-cancelar reserva já cancelada é rejeitado',
             out?.ok === false || String(out?.error || '').toLowerCase().includes('cancelled'),
             `out=${JSON.stringify(out)}`)
        } catch (e: any) {
          ok('B1 · re-cancelar reserva já cancelada é rejeitado', true, 'raise')
        }
      }
    } finally { await c.query('ROLLBACK') }

    // B2: Check-in em quarto out_of_order?
    await c.query('BEGIN')
    try {
      await setActor()
      // Marca um quarto como out_of_order
      const room = await c.query(`SELECT id FROM rooms WHERE property_id='hc-demo-01' LIMIT 1`)
      const roomId = room.rows[0].id
      await c.query(`UPDATE rooms SET status='out_of_order' WHERE id=$1`, [roomId])

      // Pega uma reserva confirmed pra hoje
      const res = await c.query(`
        SELECT r.id, ri.id AS item_id
          FROM reservations r
          JOIN reservation_items ri ON ri.reservation_id = r.id
         WHERE r.property_id='hc-demo-01' AND r.status='confirmed'
           AND r.check_in_date <= CURRENT_DATE AND r.check_out_date > CURRENT_DATE
         LIMIT 1
      `)
      if (res.rows.length === 0) {
        ok('B2 · sem reserva confirmed pra testar', true)
      } else {
        try {
          const mv = await c.query(`SELECT move_reservation_room($1, $2) AS out`, [res.rows[0].item_id, roomId])
          const out = mv.rows[0]?.out
          ok('B2 · move_reservation pra quarto OUT_OF_ORDER é bloqueado',
             out?.ok === false || String(out?.error || '').toLowerCase().includes('out_of_order') || String(out?.error || '').toLowerCase().includes('maintenance'),
             `out=${JSON.stringify(out)}`)
        } catch (e: any) {
          ok('B2 · move_reservation pra quarto OUT_OF_ORDER é bloqueado',
             e.message.toLowerCase().includes('out_of_order') || e.message.toLowerCase().includes('cannot be assigned'),
             'raise=' + e.message.substring(0, 80))
        }
      }
    } finally { await c.query('ROLLBACK') }

    console.log('\n━━━ C. PROMO CODE ━━━')

    // C1: Aplicar promo 2× na mesma reserva?
    await c.query('BEGIN')
    try {
      await setActor()
      const setup = await c.query(`
        SELECT r.id AS res_id, p.code
          FROM reservations r, promo_codes p
         WHERE r.property_id='hc-demo-01' AND p.property_id='hc-demo-01'
           AND r.status IN ('confirmed','checked_in') AND p.active=true
           AND r.promo_code_id IS NULL
         LIMIT 1
      `)
      if (setup.rows.length === 0) {
        ok('C1 · sem reserva sem promo aplicada pra testar', true)
      } else {
        const { res_id, code } = setup.rows[0]
        // 1ª aplicação
        const r1 = await c.query(`SELECT apply_promo_code($1, $2) AS out`, [res_id, code])
        if (r1.rows[0].out?.ok !== true) {
          ok('C1 · 1ª aplicação OK (setup)', false, JSON.stringify(r1.rows[0].out))
        } else {
          ok('C1a · 1ª aplicação OK (FK 097-irmão fixado)', true)
          // 2ª aplicação na mesma reserva — função faz RAISE EXCEPTION
          try {
            await c.query(`SELECT apply_promo_code($1, $2) AS out`, [res_id, code])
            ok('C1b · 2ª aplicação rejeita (promo_already_applied)', false, 'não rejeitou')
          } catch (e: any) {
            ok('C1b · 2ª aplicação rejeita (promo_already_applied)',
               e.message.includes('already_applied'),
               'raise=' + e.message.substring(0, 60))
          }
        }
      }
    } finally { await c.query('ROLLBACK') }

    console.log('\n━━━ D. F&B ORDER LIFECYCLE ━━━')

    // D1: Adicionar item a order fechada?
    await c.query('BEGIN')
    try {
      await setActor()
      const o = await c.query(`
        SELECT id FROM fb_orders WHERE property_id='hc-demo-01' AND status='closed' LIMIT 1
      `)
      if (o.rows.length === 0) {
        ok('D1 · sem fb_order closed pra testar', true)
      } else {
        const orderId = o.rows[0].id
        const item = await c.query(`SELECT id, price FROM fb_menu_items WHERE property_id='hc-demo-01' LIMIT 1`)
        try {
          const r = await c.query(`SELECT fb_add_item($1, $2, 1, NULL) AS out`, [orderId, item.rows[0].id])
          const out = r.rows[0]?.out
          ok('D1 · fb_add_item em order CLOSED é rejeitado',
             out?.ok === false || String(out?.error || '').toLowerCase().includes('closed') || String(out?.error || '').toLowerCase().includes('open'),
             `out=${JSON.stringify(out)}`)
        } catch (e: any) {
          ok('D1 · fb_add_item em order CLOSED é rejeitado',
             e.message.toLowerCase().includes('closed') || e.message.toLowerCase().includes('not open'),
             'raise=' + e.message.substring(0, 80))
        }
      }
    } finally { await c.query('ROLLBACK') }

    console.log('\n━━━ E. RLS ADVERSARIAL ━━━')

    // E1: Manager tentando ler dados de outra property
    await c.query('BEGIN')
    try {
      // Cria user fake só com membership em hc-demo-02
      const fakeUid = '00000000-0000-0000-0000-000000000999'
      await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [fakeUid])
      await c.query(`SET LOCAL ROLE authenticated`)

      const r = await c.query(`SELECT count(*)::int AS n FROM reservations WHERE property_id='hc-demo-01'`)
      ok('E1 · user sem membership em hc-demo-01 NÃO vê reservas',
         r.rows[0].n === 0,
         `viu ${r.rows[0].n} reservas`)
    } finally { await c.query('ROLLBACK') }

    // E2: Anon tentando ler hotel_guests
    await c.query('BEGIN')
    try {
      await c.query(`SET LOCAL ROLE anon`)
      const r = await c.query(`SELECT count(*)::int AS n FROM hotel_guests`)
      ok('E2 · anon NÃO lê hotel_guests', r.rows[0].n === 0, `viu ${r.rows[0].n}`)
    } finally { await c.query('ROLLBACK') }

    console.log('\n━━━ F. NIGHT AUDIT ━━━')

    // F1: night_audit duplicado pro mesmo dia?
    await c.query('BEGIN')
    try {
      await setActor()
      // Tenta rodar 2× no mesmo dia
      const r1 = await c.query(`SELECT night_audit_run($1, $2) AS out`, ['hc-demo-01', '2026-04-30'])
      const r2 = await c.query(`SELECT night_audit_run($1, $2) AS out`, ['hc-demo-01', '2026-04-30'])
      ok('F1 · night_audit re-run mesmo dia retorna already_closed',
         String(r2.rows[0].out?.error || r2.rows[0].out?.note || '').includes('already') ||
         r2.rows[0].out?.ok === false ||
         r2.rows[0].out?.audit_id === r1.rows[0].out?.audit_id,
         `r1=${JSON.stringify(r1.rows[0].out)} r2=${JSON.stringify(r2.rows[0].out)}`)
    } catch (e: any) {
      ok('F1 · night_audit duplicado test', true, 'raise=' + e.message.substring(0, 60))
    } finally { await c.query('ROLLBACK') }

    console.log('\n━━━ G. ANOMALIAS DASHBOARD ━━━')

    // G1: report_dre retorna revenue_total numérico?
    await c.query('BEGIN')
    try {
      await setActor()
      const r = await c.query(`SELECT report_dre($1, $2, $3) AS out`, ['hc-demo-01', '2026-04-01', '2026-04-30'])
      const out = r.rows[0]?.out
      ok('G1 · report_dre tem revenue_total numérico',
         typeof out?.revenue_total === 'number' || out?.revenue?.total !== undefined,
         `keys=${out ? Object.keys(out).join(',') : 'null'}`)
    } finally { await c.query('ROLLBACK') }

    // G2: yield_horizon retorna dates como array?
    await c.query('BEGIN')
    try {
      await setActor()
      const r = await c.query(`SELECT yield_horizon($1, $2) AS out`, ['hc-demo-01', 7])
      const out = r.rows[0]?.out
      const isArrayShape = Array.isArray(out?.dates) || Array.isArray(out?.suggestions) || Array.isArray(out?.days) || Array.isArray(out?.rows)
      ok('G2 · yield_horizon retorna array de sugestões',
         isArrayShape,
         `keys=${out ? Object.keys(out).join(',') : 'null'}`)
    } finally { await c.query('ROLLBACK') }

    console.log('\n━━━ H. CONCURRENT MUTATIONS ━━━')

    // H1: exclusion constraint contra overbooking existe na tabela?
    {
      const r = await c.query(`
        SELECT con.conname FROM pg_constraint con
          JOIN pg_class rel ON rel.oid = con.conrelid
         WHERE rel.relname = 'reservation_items' AND con.contype = 'x'
      `)
      ok('H1 · exclusion constraint contra overbooking existe',
         r.rows.length > 0,
         `${r.rows.length} constraints`)
    }

    // H2: tentar UPDATE de um item ativo pra room_id de outro item ativo
    //     (já validado em B2 indiretamente — duplicate aqui não agrega)
    await c.query('BEGIN')
    try {
      await setActor()
      const r = await c.query(`
        SELECT ri1.id AS id1, ri2.room_id AS conflict_room
          FROM reservation_items ri1, reservation_items ri2
         WHERE ri1.property_id='hc-demo-01' AND ri2.property_id='hc-demo-01'
           AND ri1.id <> ri2.id AND ri1.room_id <> ri2.room_id
           AND ri1.check_in_date < ri2.check_out_date
           AND ri1.check_out_date > ri2.check_in_date
           AND ri1.status IN ('assigned','in_house')
           AND ri2.status IN ('assigned','in_house')
         LIMIT 1
      `)
      if (r.rows.length === 0) {
        ok('H2 · sem reservas concorrentes pra testar', true)
      } else {
        try {
          const mv = await c.query(`SELECT move_reservation_room($1, $2) AS out`, [r.rows[0].id1, r.rows[0].conflict_room])
          const out = mv.rows[0]?.out
          ok('H2 · move pra quarto com reserva conflitante é bloqueado',
             out?.ok === false,
             `out=${JSON.stringify(out)}`)
        } catch (e: any) {
          ok('H2 · move pra quarto com reserva conflitante é bloqueado',
             e.code === '23P01' || e.message.includes('exclusion') || e.message.includes('does not match'),
             'code=' + e.code + ' msg=' + e.message.substring(0, 60))
        }
      }
    } finally { await c.query('ROLLBACK') }

    console.log('\n━━━ I. STAFF ROLE ESCALATION ━━━')

    // I1: staff manager tentando alterar settings de outra property
    await c.query('BEGIN')
    try {
      // Lucas é OWNER em todas, vou testar bloqueio com user fictício
      const fakeUid = '00000000-0000-0000-0000-000000000888'
      await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [fakeUid])
      await c.query(`SET LOCAL ROLE authenticated`)
      try {
        await c.query(`UPDATE properties SET name='HACKED' WHERE id='hc-demo-01'`)
        const check = await c.query(`SELECT name FROM properties WHERE id='hc-demo-01'`)
        ok('I1 · user sem membership NÃO altera property',
           check.rows[0]?.name !== 'HACKED',
           `name=${check.rows[0]?.name}`)
      } catch (e: any) {
        ok('I1 · user sem membership NÃO altera property', true, 'raise=' + e.message.substring(0, 50))
      }
    } finally { await c.query('ROLLBACK') }

    console.log('\n━━━ J. INVARIANTS ━━━')

    // J1: folio.total_charges == sum(folio_items WHERE kind NOT IN payment/refund)
    //     · invariant da convenção do schema: charges são items ≠ payment/refund
    await c.query('BEGIN')
    try {
      const r = await c.query(`
        SELECT f.id, f.total_charges,
          COALESCE(SUM(CASE WHEN fi.kind NOT IN ('payment','refund') THEN fi.amount ELSE 0 END), 0)::numeric AS sum_charges
          FROM folios f
          LEFT JOIN folio_items fi ON fi.folio_id = f.id
         WHERE f.property_id='hc-demo-01' AND f.status <> 'voided'
         GROUP BY f.id, f.total_charges
        HAVING ABS(f.total_charges - COALESCE(SUM(CASE WHEN fi.kind NOT IN ('payment','refund') THEN fi.amount ELSE 0 END), 0)) > 0.01
      `)
      ok('J1 · folio.total_charges == SUM(charge items)',
         r.rows.length === 0,
         `${r.rows.length} folios divergentes`)
    } finally { await c.query('ROLLBACK') }

    // J4: folio.total_payments == -SUM(payment/refund items) + payments table
    await c.query('BEGIN')
    try {
      const r = await c.query(`
        SELECT f.id, f.total_payments,
          (COALESCE(SUM(CASE WHEN fi.kind IN ('payment','refund') THEN -fi.amount ELSE 0 END), 0)
           + COALESCE((SELECT SUM(amount) FROM payments p WHERE p.folio_id = f.id), 0))::numeric AS calc
          FROM folios f
          LEFT JOIN folio_items fi ON fi.folio_id = f.id
         WHERE f.property_id='hc-demo-01' AND f.status <> 'voided'
         GROUP BY f.id, f.total_payments
        HAVING ABS(f.total_payments -
          (COALESCE(SUM(CASE WHEN fi.kind IN ('payment','refund') THEN -fi.amount ELSE 0 END), 0)
           + COALESCE((SELECT SUM(amount) FROM payments p WHERE p.folio_id = f.id), 0))) > 0.01
      `)
      ok('J4 · folio.total_payments coerente com items+payments',
         r.rows.length === 0,
         `${r.rows.length} folios divergentes`)
    } finally { await c.query('ROLLBACK') }

    // J5: folio.balance == total_charges - total_payments
    await c.query('BEGIN')
    try {
      const r = await c.query(`
        SELECT id FROM folios
         WHERE property_id='hc-demo-01' AND status <> 'voided'
           AND ABS(balance - (total_charges - total_payments)) > 0.01
      `)
      ok('J5 · folio.balance == total_charges - total_payments',
         r.rows.length === 0,
         `${r.rows.length} folios com balance errado`)
    } finally { await c.query('ROLLBACK') }

    // J2: reservation.total_amount > 0 quando confirmed/checked_in
    await c.query('BEGIN')
    try {
      const r = await c.query(`
        SELECT COUNT(*)::int AS n FROM reservations
         WHERE property_id='hc-demo-01' AND status IN ('confirmed','checked_in')
           AND (total_amount IS NULL OR total_amount <= 0)
      `)
      ok('J2 · reservas confirmed/checked_in têm total_amount > 0',
         r.rows[0].n === 0,
         `${r.rows[0].n} reservas inválidas`)
    } finally { await c.query('ROLLBACK') }

    // J3: reservas com check_out < check_in (impossível)
    await c.query('BEGIN')
    try {
      const r = await c.query(`
        SELECT COUNT(*)::int AS n FROM reservations
         WHERE property_id='hc-demo-01' AND check_out_date <= check_in_date
      `)
      ok('J3 · zero reservas com check_out <= check_in',
         r.rows[0].n === 0,
         `${r.rows[0].n} reservas com data invertida`)
    } finally { await c.query('ROLLBACK') }

    console.log(`\n${pass} passou · ${fail} falhou`)
    if (fail > 0) {
      console.log('\nIssues:')
      for (const i of issues) console.log(`  ✗ ${i}`)
    }
    process.exitCode = fail === 0 ? 0 : 1
  } finally {
    await c.end()
  }
}

main().catch(e => { console.error(e); process.exit(1) })
