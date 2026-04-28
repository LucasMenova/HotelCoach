/**
 * Fix mock data: reservas em estado inválido + cria reservas
 * confirmed prontas pra check-in.
 *
 * Problema descoberto:
 *   · 12 reservas em status='checked_in' SEM room_id (lixo do mock antigo)
 *   · 5 reservas em status='confirmed' SEM room_id (UI bloqueia check-in
 *     mostrando "Atribua um quarto antes")
 *
 * Fix:
 *   1. checked_in sem room → vira checked_out com datas preenchidas
 *   2. Cria 5 reservas NOVAS confirmed com room atribuído e datas
 *      em volta de hoje pra Lucas testar o fluxo de check-in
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
  console.log('→ Fixing mock check-in state\n')

  try {
    // ─── 1. Cleanup: checked_in sem room → checked_out ────────────
    const { rows: dirty } = await client.query<{ id: string; check_in_date: string; check_out_date: string }>(`
      SELECT r.id, ri.check_in_date::text, ri.check_out_date::text
      FROM reservations r
      JOIN reservation_items ri ON ri.reservation_id = r.id
      WHERE r.status = 'checked_in' AND ri.room_id IS NULL
    `)
    console.log(`  Found ${dirty.length} reservations checked_in WITHOUT room_id (state inválido)`)

    for (const d of dirty) {
      // Garante datas plausíveis (no passado se check_out já passou; checked_in_at sempre antes)
      const ciDate = new Date(d.check_in_date)
      const coDate = new Date(d.check_out_date)
      const ciAt = new Date(ciDate)
      ciAt.setHours(15, 0, 0, 0)
      const coAt = new Date(coDate)
      coAt.setHours(12, 0, 0, 0)

      // Se check_out já passou, marca como checked_out. Se ainda futuro, marca como cancelled (pq sem room não pode ficar in-house)
      const today = new Date(); today.setHours(0,0,0,0)
      const newStatus = coDate < today ? 'checked_out' : 'cancelled'

      if (newStatus === 'checked_out') {
        await client.query(`
          UPDATE reservations
          SET status = 'checked_out',
              checked_in_at = $2,
              checked_out_at = $3,
              updated_at = now()
          WHERE id = $1
        `, [d.id, ciAt.toISOString(), coAt.toISOString()])

        await client.query(`UPDATE reservation_items SET status = 'checked_out' WHERE reservation_id = $1`, [d.id])

        // Fecha folio se ainda aberto
        await client.query(`
          UPDATE folios SET status = 'closed', closed_at = now(), updated_at = now()
          WHERE reservation_id = $1 AND status = 'open'
        `, [d.id])
      } else {
        await client.query(`
          UPDATE reservations
          SET status = 'cancelled',
              cancelled_at = now(),
              cancelled_reason = 'Mock state cleanup — sem room_id atribuído',
              updated_at = now()
          WHERE id = $1
        `, [d.id])
        await client.query(`UPDATE reservation_items SET status = 'cancelled' WHERE reservation_id = $1`, [d.id])
        await client.query(`
          UPDATE folios SET status = 'voided', updated_at = now()
          WHERE reservation_id = $1 AND status = 'open'
        `, [d.id])
      }
    }
    console.log(`  ✓ Cleaned up ${dirty.length} dirty reservations`)

    // ─── 2. Cria 5 reservas confirmed com room pra teste check-in ──
    const { rows: props } = await client.query<{ id: string }>('SELECT id FROM properties LIMIT 1')
    const propertyId = props[0]?.id
    if (!propertyId) { console.error('No property'); return }

    // Pega room_types e rooms ativos disponíveis
    const { rows: rooms } = await client.query<{ id: string; room_type_id: string; number: string }>(`
      SELECT r.id, r.room_type_id, r.number
      FROM rooms r
      WHERE r.property_id = $1 AND r.active = true AND r.status != 'out_of_order'
      ORDER BY r.number
      LIMIT 30
    `, [propertyId])

    // Pega hotel_guests existentes
    const { rows: guests } = await client.query<{ id: string }>(`
      SELECT id FROM hotel_guests WHERE property_id = $1 LIMIT 5
    `, [propertyId])

    if (guests.length < 5) { console.error('Need at least 5 guests'); return }
    if (rooms.length < 5) { console.error('Need at least 5 rooms'); return }

    const today = new Date()
    today.setHours(0,0,0,0)

    let created = 0
    for (let i = 0; i < 5; i++) {
      const guestId = guests[i].id
      const room = rooms[i]
      const ciDate = new Date(today)
      ciDate.setDate(ciDate.getDate() + (i % 2)) // hoje ou amanhã
      const coDate = new Date(ciDate)
      coDate.setDate(coDate.getDate() + 2 + i) // 2-6 noites
      const nights = Math.round((coDate.getTime() - ciDate.getTime()) / (1000 * 60 * 60 * 24))
      const rate = 350 + (i * 50)
      const total = rate * nights
      const ciStr = ciDate.toISOString().slice(0, 10)
      const coStr = coDate.toISOString().slice(0, 10)

      const resId = `r_test_ci_${Date.now()}_${i}`
      const itemId = `${resId}_it`
      const folioId = `${resId}_f`
      const stayId = `${resId}_st`
      const code = `TEST${1000 + i}`

      // Verificar se há overlap com este room
      const { rows: overlap } = await client.query(`
        SELECT 1 FROM reservation_items ri
        JOIN reservations r ON r.id = ri.reservation_id
        WHERE ri.room_id = $1
          AND r.status IN ('confirmed', 'checked_in')
          AND ri.check_in_date < $3::date
          AND ri.check_out_date > $2::date
      `, [room.id, ciStr, coStr])
      if (overlap.length > 0) {
        console.log(`  ⊘ Skipping room ${room.number} (overlap)`)
        continue
      }

      try {
        await client.query('BEGIN')

        await client.query(`
          INSERT INTO reservations (
            id, property_id, confirmation_code, status, channel,
            primary_guest_id, adults, children, nights,
            subtotal_amount, total_amount,
            check_in_date, check_out_date, currency, payment_status,
            confirmed_at, created_at, updated_at
          ) VALUES (
            $1, $2, $3, 'confirmed', 'direct',
            $4, 1, 0, $5, $6, $7,
            $8, $9, 'BRL', 'unpaid',
            now() - interval '7 days', now() - interval '7 days', now()
          )
        `, [resId, propertyId, code, guestId, nights, total, total, ciStr, coStr])

        const breakdownJson = JSON.stringify(
          Array.from({ length: nights }, () => ({ price: rate, taxes: 0 })),
        )

        await client.query(`
          INSERT INTO reservation_items (
            id, reservation_id, property_id, room_type_id, room_id,
            check_in_date, check_out_date, nights,
            adults, children, rate_amount, total_amount, status,
            nightly_breakdown, created_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, 1, 0, $9, $10, 'pending',
            $11::jsonb, now() - interval '7 days'
          )
        `, [itemId, resId, propertyId, room.room_type_id, room.id, ciStr, coStr, nights, rate, total, breakdownJson])

        await client.query(`
          INSERT INTO folios (
            id, property_id, reservation_id, primary_guest_id, status, currency,
            total_charges, total_payments, balance, opened_at, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, 'open', 'BRL', 0, 0, 0, now(), now(), now())
        `, [folioId, propertyId, resId, guestId])

        await client.query(`
          INSERT INTO guest_stays (
            id, property_id, hotel_guest_id, reservation_item_id, is_primary, created_at
          ) VALUES ($1, $2, $3, $4, true, now())
        `, [stayId, propertyId, guestId, itemId])

        await client.query('COMMIT')
        created += 1
        console.log(`  ✓ ${code} · room ${room.number} · ${ciStr}→${coStr} · R$${total.toFixed(2)}`)
      } catch (err) {
        await client.query('ROLLBACK')
        const msg = err instanceof Error ? err.message : String(err)
        console.log(`  ⊘ Failed (${msg.slice(0, 80)})`)
      }
    }
    console.log(`\n  ✓ Created ${created} confirmed reservations ready for check-in\n`)

    // ─── 3. Resumo final ────────────────────────────────────────────
    const { rows: summary } = await client.query<{ status: string; count: string }>(`
      SELECT status, COUNT(*)::text AS count FROM reservations GROUP BY status ORDER BY status
    `)
    console.log('  Final state:')
    summary.forEach(s => console.log(`    ${s.status.padEnd(15)} ${s.count}`))

    const { rows: ready } = await client.query<{ count: string }>(`
      SELECT COUNT(*)::text AS count
      FROM reservations r
      JOIN reservation_items ri ON ri.reservation_id = r.id
      WHERE r.status = 'confirmed' AND ri.room_id IS NOT NULL
    `)
    console.log(`\n  ${ready[0].count} reservations confirmed COM room — testáveis em /manager/reservations`)

    console.log('\n✓ Mock data fixed')
  } catch (err) {
    console.error('✗ Fix failed:', err)
    process.exitCode = 1
  } finally {
    await client.end()
  }
}

main().catch(e => { console.error(e); process.exit(1) })
