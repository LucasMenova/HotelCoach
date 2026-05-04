/**
 * Refresh do estado "hoje" pra remover drifts de tempo na população demo.
 *
 * Conserta:
 *   1. Reservas fantasma (checked_in com check_out_date passado) → checked_out
 *   2. rooms.status=occupied sem reserva in-house → available + cleaning trigger
 *   3. Adiciona 4 spa appointments pra hoje (esperado >= 5)
 *   4. Move 1-2 reservas pra check_in hoje (esperado >= 3 chegadas)
 *
 * Idempotente: rodar várias vezes não quebra.
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8')
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch {}

;(async () => {
  const { Client } = await import('pg')
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()

  console.log('━━━ 1. Reservas fantasma → checked_out ━━━')
  const ghosts = await c.query(`
    SELECT id, check_out_date FROM reservations
     WHERE property_id='hc-demo-01'
       AND status='checked_in' AND check_out_date < CURRENT_DATE
  `)
  console.log(`  ${ghosts.rows.length} fantasmas encontrados`)
  for (const g of ghosts.rows) {
    await c.query(`UPDATE reservations SET status='checked_out', updated_at=now() WHERE id=$1`, [g.id])
    await c.query(`UPDATE reservation_items SET status='checked_out', updated_at=now() WHERE reservation_id=$1`, [g.id])
    console.log(`  ✓ ${g.id} (check_out era ${g.check_out_date.toISOString().slice(0,10)})`)
  }

  console.log('\n━━━ 2. rooms.status=occupied sem in-house → available ━━━')
  const ghostRooms = await c.query(`
    SELECT r.id FROM rooms r
     WHERE r.property_id='hc-demo-01' AND r.status='occupied'
       AND NOT EXISTS (
         SELECT 1 FROM reservation_items ri
          WHERE ri.room_id=r.id AND ri.status='in_house'
       )
  `)
  console.log(`  ${ghostRooms.rows.length} quartos órfãos`)
  for (const r of ghostRooms.rows) {
    await c.query(`UPDATE rooms SET status='cleaning', updated_at=now() WHERE id=$1`, [r.id])
    console.log(`  ✓ ${r.id} → cleaning`)
  }

  console.log('\n━━━ 3. Spa hoje >= 5 ━━━')
  const spaToday = await c.query(`
    SELECT COUNT(*)::int AS n FROM spa_appointments
     WHERE property_id='hc-demo-01' AND scheduled_at::date = CURRENT_DATE
  `)
  const need = Math.max(0, 5 - spaToday.rows[0].n)
  console.log(`  hoje tem ${spaToday.rows[0].n}, faltam ${need}`)

  if (need > 0) {
    const setup = await c.query(`
      SELECT g.id AS guest_id, g.full_name, g.phone, g.email, r.id AS reservation_id
        FROM hotel_guests g
        JOIN reservations r ON r.primary_guest_id = g.id
        JOIN reservation_items ri ON ri.reservation_id = r.id
       WHERE r.property_id='hc-demo-01' AND r.status='checked_in' AND ri.status='in_house'
       LIMIT $1
    `, [need])
    const treatments = await c.query(`SELECT id, duration_minutes, price, therapist_commission_pct AS commission_pct FROM spa_treatments WHERE property_id='hc-demo-01' AND active=true LIMIT 5`)
    const therapists = await c.query(`SELECT id FROM spa_therapists WHERE property_id='hc-demo-01' AND active=true LIMIT 3`)

    // Fallback: se in-house não chegou no need, adicionar walk-ins externos
    while (setup.rows.length < need) {
      setup.rows.push({
        guest_id: null,
        full_name: `Walk-in ${setup.rows.length + 1}`,
        phone: '+55 21 9999-' + String(1000 + setup.rows.length).slice(-4),
        email: null,
        reservation_id: null,
      })
    }

    if (setup.rows.length > 0 && treatments.rows.length > 0 && therapists.rows.length > 0) {
      let inserted = 0
      for (let i = 0; i < setup.rows.length; i++) {
        const g = setup.rows[i]
        const tr = treatments.rows[i % treatments.rows.length]
        const ther = therapists.rows[i % therapists.rows.length]
        const startHour = 10 + i
        const id = `spa-refresh-${Date.now()}-${i}`
        const commissionAmount = Number(tr.price) * Number(tr.commission_pct) / 100
        try {
          await c.query(`
            INSERT INTO spa_appointments (
              id, property_id, treatment_id, therapist_id, reservation_id,
              guest_name, guest_phone, guest_email,
              scheduled_at, duration_minutes, ends_at,
              price, commission_pct, commission_amount, status
            ) VALUES (
              $1, 'hc-demo-01', $2, $3, $4,
              $5, $6, $7,
              (CURRENT_DATE + make_time($8::int, 0, 0))::timestamptz,
              $9::int,
              (CURRENT_DATE + make_time($8::int, 0, 0))::timestamptz + ($9::int * INTERVAL '1 minute'),
              $10, $11, $12, 'scheduled'
            )
          `, [id, tr.id, ther.id, g.reservation_id, g.full_name, g.phone, g.email, startHour, tr.duration_minutes, tr.price, tr.commission_pct, commissionAmount])
          inserted++
        } catch (e: any) {
          console.log(`  ✗ skip · ${e.message.substring(0, 80)}`)
        }
      }
      console.log(`  ✓ ${inserted} spa appointments adicionados`)
    } else {
      console.log(`  ⚠ setup incompleto · skipping`)
    }
  }

  console.log('\n━━━ 4. Chegadas hoje >= 3 ━━━')
  const arr = await c.query(`
    SELECT COUNT(*)::int AS n FROM reservations
     WHERE property_id='hc-demo-01' AND status='confirmed' AND check_in_date = CURRENT_DATE
  `)
  const arrNeed = Math.max(0, 3 - arr.rows[0].n)
  console.log(`  hoje tem ${arr.rows[0].n} chegadas, faltam ${arrNeed}`)

  if (arrNeed > 0) {
    // Pega reservas confirmed futuras e move pra hoje
    const future = await c.query(`
      SELECT id, check_in_date, check_out_date FROM reservations
       WHERE property_id='hc-demo-01' AND status='confirmed' AND check_in_date > CURRENT_DATE
       ORDER BY check_in_date LIMIT $1
    `, [arrNeed])
    let moved = 0
    for (const r of future.rows) {
      const oldCi: Date = r.check_in_date
      const oldCo: Date = r.check_out_date
      const days = Math.round((oldCo.getTime() - oldCi.getTime()) / 86400000)
      // novo check_in = hoje, check_out = hoje + days
      try {
        await c.query(`
          UPDATE reservations
             SET check_in_date = CURRENT_DATE,
                 check_out_date = CURRENT_DATE + ($1 || ' days')::interval,
                 updated_at = now()
           WHERE id = $2
        `, [days, r.id])
        await c.query(`
          UPDATE reservation_items
             SET check_in_date = CURRENT_DATE,
                 check_out_date = CURRENT_DATE + ($1 || ' days')::interval
           WHERE reservation_id = $2
        `, [days, r.id])
        moved++
        console.log(`  ✓ ${r.id} movida pra hoje (${days}d)`)
      } catch (e: any) {
        console.log(`  ✗ ${r.id} · ${e.message.substring(0, 60)}`)
      }
    }
    console.log(`  ✓ ${moved} chegadas adicionadas pra hoje`)
  }

  console.log('\n━━━ Estado final ━━━')
  const final = await c.query(`
    SELECT
      (SELECT COUNT(*) FROM reservations WHERE property_id='hc-demo-01' AND status='checked_in' AND check_out_date < CURRENT_DATE) AS ghosts,
      (SELECT COUNT(*) FROM reservations WHERE property_id='hc-demo-01' AND status='confirmed' AND check_in_date = CURRENT_DATE) AS arrivals_today,
      (SELECT COUNT(*) FROM spa_appointments WHERE property_id='hc-demo-01' AND scheduled_at::date = CURRENT_DATE) AS spa_today,
      (SELECT COUNT(*) FROM rooms r WHERE r.property_id='hc-demo-01' AND r.status='occupied'
         AND NOT EXISTS (SELECT 1 FROM reservation_items ri WHERE ri.room_id=r.id AND ri.status='in_house')) AS ghost_rooms
  `)
  console.log(JSON.stringify(final.rows[0]))

  process.exit(0)
})().catch(e => { console.error(e.message); console.error(e.stack); process.exit(1) })
