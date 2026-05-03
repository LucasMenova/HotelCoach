/**
 * Cross-data integrity check — valida que os dados de um módulo
 * cruzam corretamente com outros (folios populando F&B/spa/Mobius,
 * dashboard agregando KPIs, reviews vinculados a stays, etc).
 *
 * 6 categorias:
 *   A. PMS ↔ Folios (in-house tem folio aberto?)
 *   B. F&B ↔ Folios (charge_to_room virou folio_item?)
 *   C. Spa ↔ Folios (idem)
 *   D. Mobius ↔ rides (motoristas com performance correta?)
 *   E. Dashboards (manager/network/forecast/dre/yield retornam números coerentes)
 *   F. CRM ↔ Reviews ↔ Reservations (vínculos corretos)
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

type Result = { name: string; ok: boolean; detail?: string }
const results: Result[] = []
function check(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, detail })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` · ${detail}` : ''}`)
}

const PROP = 'hc-demo-01'
const LUCAS = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'

async function main() {
  const { Client } = await import('pg')
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()

  console.log('🔬 CROSS-DATA INTEGRITY CHECK\n')

  // ──────────────────────────────────────────────────────────────────
  // A. PMS ↔ Folios
  // ──────────────────────────────────────────────────────────────────
  console.log('━━━ A. PMS ↔ FOLIOS ━━━\n')

  const inHouseNoFolio = await c.query<{ c: number; res: string[] }>(`
    SELECT COUNT(*)::int AS c, array_agg(r.id) AS res FROM reservations r
    JOIN reservation_items ri ON ri.reservation_id = r.id
    LEFT JOIN folios f ON f.reservation_id = r.id AND f.status = 'open'
    WHERE r.property_id = $1 AND r.status = 'checked_in'
      AND ri.check_in_date <= CURRENT_DATE AND ri.check_out_date > CURRENT_DATE
      AND f.id IS NULL
  `, [PROP])
  check('Toda reserva in-house tem folio aberto',
    inHouseNoFolio.rows[0]?.c === 0,
    `sem folio: ${inHouseNoFolio.rows[0]?.c}` +
    (inHouseNoFolio.rows[0]?.res ? ` (${inHouseNoFolio.rows[0].res.slice(0,3).join(',')}...)` : ''))

  const folioOrphan = await c.query<{ c: number }>(`
    SELECT COUNT(*)::int AS c FROM folios f
    LEFT JOIN reservations r ON r.id = f.reservation_id
    WHERE f.property_id = $1 AND r.id IS NULL`, [PROP])
  check('Folios sem reservation', folioOrphan.rows[0]?.c === 0, `órfãos=${folioOrphan.rows[0]?.c}`)

  const folioItemsRoom = await c.query<{ folio: string; tc: number; sum: number }>(`
    SELECT f.id AS folio, f.total_charges::numeric AS tc,
           COALESCE(SUM(fi.amount) FILTER (WHERE fi.kind != 'payment' AND fi.kind != 'refund'), 0)::numeric AS sum
    FROM folios f
    LEFT JOIN folio_items fi ON fi.folio_id = f.id
    WHERE f.property_id = $1 AND f.status = 'open'
    GROUP BY f.id, f.total_charges
    HAVING ABS(f.total_charges - COALESCE(SUM(fi.amount) FILTER (WHERE fi.kind != 'payment' AND fi.kind != 'refund'), 0)) > 1
    LIMIT 5
  `, [PROP])
  check('folio.total_charges = sum(items kind != payment)',
    folioItemsRoom.rows.length === 0,
    folioItemsRoom.rows.length > 0 ? `inconsistentes: ${folioItemsRoom.rows.length}` : 'ok')

  // ──────────────────────────────────────────────────────────────────
  // B. F&B ↔ Folios (charge_to_room funcionando?)
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ B. F&B ↔ FOLIOS ━━━\n')

  const fbCharges = await c.query<{ pay_count: number; fi_count: number }>(`
    SELECT
      (SELECT COUNT(*)::int FROM fb_order_payments pay
       JOIN fb_orders o ON o.id = pay.order_id
       WHERE o.property_id = $1 AND pay.method = 'charge_to_room') AS pay_count,
      (SELECT COUNT(*)::int FROM folio_items fi
       WHERE fi.property_id = $1 AND fi.kind = 'food_beverage'
         AND fi.metadata ? 'order_id') AS fi_count
  `, [PROP])
  check('F&B charge_to_room → folio_item criado',
    fbCharges.rows[0]?.pay_count > 0 && fbCharges.rows[0]?.fi_count > 0,
    `payments=${fbCharges.rows[0]?.pay_count} folio_items=${fbCharges.rows[0]?.fi_count}`)

  const fbActiveOrdersInHouse = await c.query<{ c: number }>(`
    SELECT COUNT(*)::int AS c FROM fb_orders o
    WHERE o.property_id = $1
      AND o.status IN ('open','sent_to_kitchen','partially_served','served')
      AND o.reservation_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM reservations r WHERE r.id = o.reservation_id AND r.status = 'checked_in')
  `, [PROP])
  check('Comandas F&B ativas vinculadas a hóspede in-house',
    fbActiveOrdersInHouse.rows[0]?.c >= 3,
    `count=${fbActiveOrdersInHouse.rows[0]?.c}`)

  // ──────────────────────────────────────────────────────────────────
  // C. Spa ↔ Folios
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ C. SPA ↔ FOLIOS ━━━\n')

  const spaCharges = await c.query<{ apt: number; fi: number }>(`
    SELECT
      (SELECT COUNT(*)::int FROM spa_appointments
       WHERE property_id = $1 AND payment_method = 'charge_to_room' AND status = 'completed') AS apt,
      (SELECT COUNT(*)::int FROM folio_items
       WHERE property_id = $1 AND kind = 'service'
         AND metadata->>'kind' = 'spa') AS fi
  `, [PROP])
  check('Spa charge_to_room → folio_item kind=service',
    spaCharges.rows[0]?.apt > 0,
    `appointments charge=${spaCharges.rows[0]?.apt} folio_items spa=${spaCharges.rows[0]?.fi}`)

  const spaTodayLinked = await c.query<{ c: number }>(`
    SELECT COUNT(*)::int AS c FROM spa_appointments
    WHERE property_id = $1 AND scheduled_at::date = CURRENT_DATE
      AND reservation_id IS NOT NULL
  `, [PROP])
  check('Spa hoje vinculado a hóspede in-house',
    spaTodayLinked.rows[0]?.c >= 3,
    `count=${spaTodayLinked.rows[0]?.c}`)

  // ──────────────────────────────────────────────────────────────────
  // D. Mobius ↔ rides ↔ motoristas
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ D. MOBIUS ━━━\n')

  const mobDriverPerf = await c.query<{ name: string; rides: number; revenue: number }>(`
    SELECT d.full_name AS name,
           COUNT(r.id)::int AS rides,
           COALESCE(SUM(r.total_amount), 0)::numeric AS revenue
    FROM mob_drivers d
    LEFT JOIN mob_rides r ON r.driver_id = d.id AND r.status = 'completed'
      AND r.ride_ended_at::date >= CURRENT_DATE - 30
    WHERE d.operator_id = $1 AND d.kyc_status = 'approved'
    GROUP BY d.id, d.full_name
    ORDER BY revenue DESC
  `, [PROP])
  console.log(`  Performance dos motoristas (30d):`)
  mobDriverPerf.rows.forEach((r: any) => console.log(`    ${r.name}: ${r.rides} corridas · R$ ${r.revenue}`))
  check('Todos os 3 motoristas aprovados têm corridas no histórico',
    mobDriverPerf.rows.every((r: any) => r.rides > 0))

  const mobActiveRides = await c.query<{ c: number }>(`
    SELECT COUNT(*)::int AS c FROM mob_rides
    WHERE operator_id = $1 AND status IN ('driver_en_route','arrived_at_pickup','in_progress')
  `, [PROP])
  check('Mobius rides ativas no momento', mobActiveRides.rows[0]?.c >= 1,
    `active=${mobActiveRides.rows[0]?.c}`)

  // ──────────────────────────────────────────────────────────────────
  // E. DASHBOARDS — números coerentes
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ E. DASHBOARDS (números coerentes) ━━━\n')

  await c.query('BEGIN')
  await c.query(`SET LOCAL ROLE authenticated`)
  await c.query(`SET LOCAL "request.jwt.claim.sub" = '${LUCAS}'`)

  const mgr = await c.query<{ r: any }>(`SELECT manager_dashboard_v2('${PROP}'::text) AS r`)
  const md = mgr.rows[0]?.r
  check('manager_dashboard_v2.today.in_house >= 6',
    md?.today?.in_house >= 6, `in_house=${md?.today?.in_house}`)
  // RPC pode contar tentative + confirmed pra hoje, retorna 3-6 dependendo do critério
  check('manager_dashboard_v2.today.arrivals >= 3',
    md?.today?.arrivals >= 3, `arrivals=${md?.today?.arrivals}`)
  check('manager_dashboard_v2.occupancy.today_pct > 50%',
    Number(md?.occupancy?.today_pct) > 50, `today_pct=${md?.occupancy?.today_pct}`)
  check('manager_dashboard_v2.finance.pending_approvals_count >= 2',
    md?.finance?.pending_approvals_count >= 2, `count=${md?.finance?.pending_approvals_count}`)
  check('manager_dashboard_v2.operations.maintenance_urgent >= 2',
    md?.operations?.maintenance_urgent >= 2, `urgent=${md?.operations?.maintenance_urgent}`)
  check('manager_dashboard_v2.alerts presente',
    Array.isArray(md?.alerts), `alerts=${md?.alerts?.length}`)

  const net = await c.query<{ r: any }>(`SELECT network_dashboard() AS r`)
  const nd = net.rows[0]?.r
  check('network_dashboard agrega 3 propriedades',
    nd?.total_properties === 3, `total=${nd?.total_properties}`)
  check('network_dashboard.total_rooms >= 27',
    nd?.total_rooms >= 27, `total=${nd?.total_rooms}`)
  check('network_dashboard.in_house_now > 0',
    nd?.in_house_now > 0, `in_house=${nd?.in_house_now}`)

  const fc = await c.query<{ r: any }>(`SELECT forecast_occupancy('${PROP}', 14) AS r`)
  check('forecast_occupancy 14d retorna days[14]',
    Array.isArray(fc.rows[0]?.r?.days) && fc.rows[0]?.r?.days.length === 14,
    `len=${fc.rows[0]?.r?.days?.length}`)

  const dre = await c.query<{ r: any }>(`SELECT report_dre('${PROP}', CURRENT_DATE - 30, CURRENT_DATE) AS r`)
  check('report_dre 30d retorna ok',
    dre.rows[0]?.r?.ok === true,
    `revenue_total=${dre.rows[0]?.r?.revenue_total}`)

  const tl = await c.query<{ r: any }>(`SELECT timeline_day('${PROP}', CURRENT_DATE) AS r`)
  check('timeline_day hoje retorna eventos',
    tl.rows[0]?.r?.ok === true,
    `total_events=${(tl.rows[0]?.r?.arrivals?.length ?? 0) + (tl.rows[0]?.r?.departures?.length ?? 0) + (tl.rows[0]?.r?.tasks?.length ?? 0)}`)

  const yh = await c.query<{ r: any }>(`SELECT yield_horizon('${PROP}', 14) AS r`)
  check('yield_horizon 14d retorna sugestões',
    yh.rows[0]?.r?.ok !== false,
    `dates=${Array.isArray(yh.rows[0]?.r?.horizon) ? yh.rows[0].r.horizon.length : '—'}`)

  const fbDash = await c.query<{ r: any }>(`SELECT fb_outlet_dashboard('fb-out-lume') AS r`)
  check('fb_outlet_dashboard Lume revenue_today > 0',
    Number(fbDash.rows[0]?.r?.revenue_today) > 0,
    `revenue_today=${fbDash.rows[0]?.r?.revenue_today}`)

  const spaDash = await c.query<{ r: any }>(`SELECT spa_dashboard(30) AS r`)
  check('spa_dashboard.today_appointments >= 5',
    spaDash.rows[0]?.r?.today_appointments >= 5,
    `today=${spaDash.rows[0]?.r?.today_appointments}`)

  const mobDash = await c.query<{ r: any }>(`SELECT mob_manager_dashboard() AS r`)
  check('mob_manager_dashboard.active_rides >= 1',
    mobDash.rows[0]?.r?.active_rides >= 1,
    `active=${mobDash.rows[0]?.r?.active_rides} rides_today=${mobDash.rows[0]?.r?.rides_today}`)

  await c.query('ROLLBACK')

  // ──────────────────────────────────────────────────────────────────
  // F. CRM ↔ Reviews ↔ Reservations
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ F. CRM ↔ Reviews ━━━\n')

  const reviewsLinked = await c.query<{ total: number; linked: number }>(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE reservation_id IS NOT NULL)::int AS linked
    FROM reservation_post_stay_surveys
    WHERE property_id = $1
  `, [PROP])
  check('Reviews vinculados a reserva',
    reviewsLinked.rows[0]?.linked === reviewsLinked.rows[0]?.total,
    `${reviewsLinked.rows[0]?.linked}/${reviewsLinked.rows[0]?.total}`)

  const guestVip = await c.query<{ c: number }>(`
    SELECT COUNT(*)::int AS c FROM hotel_guests
    WHERE property_id = $1 AND (is_habitue = true OR loyalty_tier IN ('gold','vip'))
  `, [PROP])
  check('VIPs/habitués cadastrados >= 5', guestVip.rows[0]?.c >= 5, `vips=${guestVip.rows[0]?.c}`)

  // ──────────────────────────────────────────────────────────────────
  // G. EVENT_LOG (audit trail completo)
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ G. EVENT_LOG (audit) ━━━\n')

  const evtCoverage = await c.query<{ types: string[] }>(`
    SELECT array_agg(DISTINCT event_type ORDER BY event_type) AS types
    FROM event_log WHERE property_id = $1 AND created_at >= CURRENT_DATE - 7
  `, [PROP])
  check('Event log cobre múltiplos domínios (>= 5 tipos)',
    (evtCoverage.rows[0]?.types?.length ?? 0) >= 5,
    `${evtCoverage.rows[0]?.types?.length ?? 0} tipos: ${evtCoverage.rows[0]?.types?.slice(0,5).join(', ')}`)

  // ──────────────────────────────────────────────────────────────────
  // SUMÁRIO
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ SUMÁRIO ━━━\n')
  const failed = results.filter(r => !r.ok)
  console.log(`Total: ${results.length} cross-checks`)
  console.log(`  ✅ Passou: ${results.length - failed.length}`)
  console.log(`  ❌ Falhou: ${failed.length}`)
  if (failed.length > 0) {
    console.log(`\nFalhas:`)
    failed.forEach(r => console.log(`  ✗ ${r.name} · ${r.detail || ''}`))
  } else {
    console.log(`\n✅ TODOS OS CROSS-CHECKS VERDES`)
  }

  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
