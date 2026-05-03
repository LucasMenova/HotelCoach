/**
 * Diagnóstico end-to-end · revisão de dados, segurança e fluxo.
 *
 * Valida:
 *   1. COBERTURA — todas as tabelas críticas têm dados mínimos
 *   2. RPCs — chamadas autenticadas retornam ok com payloads esperados
 *   3. RLS — sem session = sem dados; com session = filtro por property_id
 *   4. TRIGGERS — touch_updated_at, recalc_order_totals, etc
 *   5. CONSISTÊNCIA — FKs, status flow, agregados batem
 *   6. SEGURANÇA — manager não vê outras properties, staff não escala privilege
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

type Result = { name: string; ok: boolean; detail?: string; severity?: 'low'|'med'|'high' }
const results: Result[] = []
function check(name: string, ok: boolean, detail?: string, severity: 'low'|'med'|'high' = 'med') {
  results.push({ name, ok, detail, severity })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` · ${detail}` : ''}`)
}

const LUCAS_AUTH = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'
const PROP = 'hc-demo-01'

async function main() {
  const { Client } = await import('pg')
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()

  console.log('🔍 DIAGNÓSTICO END-TO-END · REVISÃO COMPLETA\n')

  // ──────────────────────────────────────────────────────────────────
  // 1. COBERTURA DE DADOS — tabelas críticas têm dados suficientes
  // ──────────────────────────────────────────────────────────────────
  console.log('━━━ 1. COBERTURA DE DADOS ━━━\n')

  type Cov = { table: string; min: number; sev?: 'low'|'med'|'high' }
  const coverage: Cov[] = [
    { table: 'reservations', min: 50 },
    { table: 'reservation_items', min: 50 },
    { table: 'folios', min: 30 },
    { table: 'folio_items', min: 100 },
    { table: 'hotel_guests', min: 50 },
    { table: 'rooms', min: 11 },
    { table: 'room_types', min: 3 },
    { table: 'rate_plans', min: 1 },
    { table: 'rates', min: 100 },
    { table: 'profiles', min: 10 },
    { table: 'staff_members', min: 5 },
    { table: 'fb_outlets', min: 2 },
    { table: 'fb_menu_items', min: 30 },
    { table: 'fb_orders', min: 8, sev: 'high' },
    { table: 'fb_order_items', min: 20 },
    { table: 'spa_treatments', min: 8 },
    { table: 'spa_therapists', min: 3 },
    { table: 'spa_appointments', min: 15 },
    { table: 'mob_drivers', min: 5 },
    { table: 'mob_vehicles', min: 6 },
    { table: 'mob_ride_requests', min: 10 },
    { table: 'mob_rides', min: 5 },
    { table: 'mob_tour_packages', min: 4 },
    { table: 'event_venues', min: 3 },
    { table: 'events', min: 4 },
    { table: 'housekeeping_tasks', min: 8 },
    { table: 'maintenance_tickets', min: 8 },
    { table: 'lost_and_found', min: 5 },
    { table: 'inventory_items', min: 15 },
    { table: 'laundry_orders', min: 5 },
    { table: 'reservation_post_stay_surveys', min: 20 },
    { table: 'marketing_campaigns', min: 3 },
    { table: 'marketing_campaign_recipients', min: 15 },
    { table: 'corporate_accounts', min: 3 },
    { table: 'contracts', min: 3 },
    { table: 'documents', min: 5 },
    { table: 'cashier_sessions', min: 1 },
    { table: 'night_audits', min: 25 },
    { table: 'cash_closures', min: 25 },
    { table: 'channel_sync_log', min: 50 },
    { table: 'event_log', min: 50 },
  ]

  for (const cov of coverage) {
    const r = await c.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM ${cov.table}`)
    const n = r.rows[0]?.c ?? 0
    check(`${cov.table.padEnd(38)} >= ${cov.min}`, n >= cov.min, `count=${n}`, cov.sev)
  }

  // ──────────────────────────────────────────────────────────────────
  // 2. ESTADO REALISTA HOJE
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ 2. ESTADO REALISTA HOJE ━━━\n')

  const inHouse = await c.query<{ c: number }>(
    `SELECT COUNT(DISTINCT r.id)::int AS c FROM reservations r
     JOIN reservation_items ri ON ri.reservation_id = r.id
     WHERE r.property_id = $1 AND r.status = 'checked_in'
       AND ri.check_in_date <= CURRENT_DATE AND ri.check_out_date > CURRENT_DATE`, [PROP]
  )
  check('reservas in-house >= 6 (hotel cheio)', inHouse.rows[0]?.c >= 6, `in-house=${inHouse.rows[0]?.c}`, 'high')

  const arrivalsToday = await c.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM reservations
     WHERE property_id = $1 AND status = 'confirmed' AND check_in_date = CURRENT_DATE`, [PROP]
  )
  check('chegadas hoje >= 2', arrivalsToday.rows[0]?.c >= 2, `count=${arrivalsToday.rows[0]?.c}`)

  const fbActive = await c.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM fb_orders
     WHERE property_id = $1 AND status IN ('open','sent_to_kitchen','partially_served','served')`, [PROP]
  )
  check('comandas F&B ativas >= 5', fbActive.rows[0]?.c >= 5, `count=${fbActive.rows[0]?.c}`, 'high')

  const spaToday = await c.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM spa_appointments
     WHERE property_id = $1 AND scheduled_at::date = CURRENT_DATE`, [PROP]
  )
  check('spa hoje >= 5', spaToday.rows[0]?.c >= 5, `count=${spaToday.rows[0]?.c}`)

  const mobActive = await c.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM mob_ride_requests
     WHERE operator_id = $1 AND status IN ('pending','matching','in_progress')`, [PROP]
  )
  check('mobius ride_requests ativas >= 3', mobActive.rows[0]?.c >= 3, `count=${mobActive.rows[0]?.c}`)

  const maintUrgent = await c.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM maintenance_tickets
     WHERE property_id = $1 AND priority = 'urgent' AND status NOT IN ('completed','cancelled','resolved')`, [PROP]
  )
  check('manutenção urgente >= 1', maintUrgent.rows[0]?.c >= 1, `count=${maintUrgent.rows[0]?.c}`)

  // ──────────────────────────────────────────────────────────────────
  // 3. RPCs PRINCIPAIS RETORNAM OK
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ 3. RPCs PRINCIPAIS (autenticado como Lucas) ━━━\n')

  await c.query('BEGIN')
  await c.query(`SET LOCAL ROLE authenticated`)
  await c.query(`SET LOCAL "request.jwt.claim.sub" = '${LUCAS_AUTH}'`)

  const rpcs = [
    { name: 'manager_dashboard_v2', sql: `SELECT manager_dashboard_v2('${PROP}'::text) AS r` },
    { name: 'fb_list_outlets', sql: `SELECT fb_list_outlets() AS r` },
    { name: 'fb_outlet_dashboard', sql: `SELECT fb_outlet_dashboard('fb-out-lume') AS r` },
    { name: 'spa_dashboard', sql: `SELECT spa_dashboard(30) AS r` },
    { name: 'mob_manager_dashboard', sql: `SELECT mob_manager_dashboard() AS r` },
    { name: 'mob_calc_fare', sql: `SELECT mob_calc_fare('luxury', 35, 60) AS r` },
    { name: 'mice_dashboard', sql: `SELECT mice_dashboard() AS r` },
    { name: 'network_dashboard', sql: `SELECT network_dashboard() AS r` },
    { name: 'forecast_occupancy', sql: `SELECT forecast_occupancy('${PROP}', 30) AS r` },
    { name: 'forecast_revenue', sql: `SELECT forecast_revenue('${PROP}', 30) AS r` },
    { name: 'report_dre', sql: `SELECT report_dre('${PROP}', CURRENT_DATE - 30, CURRENT_DATE) AS r` },
    { name: 'guest_crm_segments', sql: `SELECT guest_crm_segments('${PROP}') AS r` },
    { name: 'yield_horizon', sql: `SELECT yield_horizon('${PROP}', 14) AS r` },
    { name: 'yield_kpi_summary', sql: `SELECT yield_kpi_summary('${PROP}', 14) AS r` },
    { name: 'timeline_day', sql: `SELECT timeline_day('${PROP}', CURRENT_DATE) AS r` },
  ]

  for (const r of rpcs) {
    // Cada RPC roda em sua própria transaction pra que falha não cascateie
    await c.query('SAVEPOINT rpc_test')
    try {
      const q = await c.query<{ r: any }>(r.sql)
      const data = q.rows[0]?.r
      const ok = data && data.ok !== false
      check(`RPC ${r.name}`, !!ok, ok ? 'ok' : `error=${data?.error || 'no data'}`, 'high')
    } catch (e: any) {
      await c.query('ROLLBACK TO SAVEPOINT rpc_test')
      check(`RPC ${r.name}`, false, `EXCEPTION: ${e.message?.slice(0, 80)}`, 'high')
    }
    await c.query('RELEASE SAVEPOINT rpc_test')
  }

  await c.query('ROLLBACK')

  // ──────────────────────────────────────────────────────────────────
  // 4. RLS — sem session NÃO retorna dados sensíveis
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ 4. RLS (Row Level Security) ━━━\n')

  await c.query('BEGIN')
  await c.query(`SET LOCAL ROLE authenticated`)
  // Sem SET request.jwt.claim.sub — query deve retornar 0 rows pra dados RLS-protected
  try {
    const noAuth = await c.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM reservations`)
    check('RLS bloqueia reservations sem auth', noAuth.rows[0]?.c === 0,
      `rows=${noAuth.rows[0]?.c} (esperado 0)`, 'high')
  } catch (e: any) {
    check('RLS reservations sem auth', true, 'permission denied (esperado)', 'high')
  }
  try {
    const noAuthFB = await c.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM fb_orders`)
    check('RLS bloqueia fb_orders sem auth', noAuthFB.rows[0]?.c === 0,
      `rows=${noAuthFB.rows[0]?.c} (esperado 0)`, 'high')
  } catch (e: any) {
    check('RLS fb_orders sem auth', true, 'permission denied', 'high')
  }
  await c.query('ROLLBACK')

  // Com auth do Lucas — vê só hc-demo-01
  await c.query('BEGIN')
  await c.query(`SET LOCAL ROLE authenticated`)
  await c.query(`SET LOCAL "request.jwt.claim.sub" = '${LUCAS_AUTH}'`)

  const lucasReservations = await c.query<{ c: number; props: string[] }>(`
    SELECT COUNT(*)::int AS c, array_agg(DISTINCT property_id) AS props FROM reservations
  `)
  check('Lucas só vê hc-demo-01,02,03 (memberships)',
    lucasReservations.rows[0]?.props?.every((p: string) =>
      ['hc-demo-01', 'hc-demo-02', 'hc-demo-03'].includes(p)) === true,
    `props=${lucasReservations.rows[0]?.props?.join(',')}`, 'high')

  await c.query('ROLLBACK')

  // ──────────────────────────────────────────────────────────────────
  // 5. CONSISTÊNCIA — agregados batem
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ 5. CONSISTÊNCIA ━━━\n')

  // Quartos in-house: status='occupied' deve bater com reservas in-house
  const occRooms = await c.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM rooms WHERE property_id = $1 AND status = 'occupied'`, [PROP]
  )
  const occByRes = await c.query<{ c: number }>(
    `SELECT COUNT(DISTINCT ri.room_id)::int AS c FROM reservations r
     JOIN reservation_items ri ON ri.reservation_id = r.id
     WHERE r.property_id = $1 AND r.status = 'checked_in'
       AND ri.check_in_date <= CURRENT_DATE AND ri.check_out_date > CURRENT_DATE
       AND ri.room_id IS NOT NULL`, [PROP]
  )
  check('rooms.status=occupied vs in-house reservations',
    occRooms.rows[0]?.c === occByRes.rows[0]?.c,
    `rooms_occupied=${occRooms.rows[0]?.c} vs reservations_in_house=${occByRes.rows[0]?.c}`,
    'med')

  // Folios abertos têm reserva associada
  const folioOrphan = await c.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM folios f
     LEFT JOIN reservations r ON r.id = f.reservation_id
     WHERE f.property_id = $1 AND r.id IS NULL`, [PROP]
  )
  check('folios sem reservation_id', folioOrphan.rows[0]?.c === 0,
    `órfãos=${folioOrphan.rows[0]?.c}`)

  // F&B order_items: line_total = unit_price * quantity
  const fbBadTotal = await c.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM fb_order_items
     WHERE ABS(line_total - (unit_price * quantity)) > 0.01`
  )
  check('fb_order_items: line_total = unit_price * quantity',
    fbBadTotal.rows[0]?.c === 0, `inconsistentes=${fbBadTotal.rows[0]?.c}`)

  // Trigger fb_recalc: order.subtotal = sum(items)
  const fbBadSubtotal = await c.query<{ ords: string[] }>(`
    SELECT array_agg(o.id) AS ords FROM fb_orders o
    WHERE o.status NOT IN ('cancelled') AND ABS(o.subtotal - COALESCE((
      SELECT SUM(line_total) FROM fb_order_items WHERE order_id = o.id AND status != 'cancelled'
    ), 0)) > 0.01
    LIMIT 5
  `)
  check('trigger fb_recalc_order_totals consistente',
    !fbBadSubtotal.rows[0]?.ords || fbBadSubtotal.rows[0]?.ords.length === 0,
    fbBadSubtotal.rows[0]?.ords ? `divergentes: ${fbBadSubtotal.rows[0].ords.join(',')}` : 'ok')

  // Reservations status flow: checked_in não pode ter check_out_date < hoje
  const ghostInHouse = await c.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM reservations
     WHERE property_id = $1 AND status = 'checked_in' AND check_out_date < CURRENT_DATE`, [PROP]
  )
  check('sem reservas fantasma (checked_in com check_out passado)',
    ghostInHouse.rows[0]?.c === 0, `fantasmas=${ghostInHouse.rows[0]?.c}`, 'high')

  // ──────────────────────────────────────────────────────────────────
  // 6. SEGURANÇA — privilege escalation check
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ 6. SEGURANÇA ━━━\n')

  await c.query('BEGIN')
  await c.query(`SET LOCAL ROLE authenticated`)
  await c.query(`SET LOCAL "request.jwt.claim.sub" = '${LUCAS_AUTH}'`)

  // Lucas é manager — não deveria poder modificar property_memberships diretamente
  try {
    await c.query(`INSERT INTO property_memberships (auth_user_id, property_id, role)
                   VALUES ('00000000-0000-0000-0000-000000000000', '${PROP}', 'owner')`)
    check('manager NÃO pode escalar role pra owner', false, 'INSERT permitido!', 'high')
    await c.query('ROLLBACK TO SAVEPOINT s1') // dummy
  } catch (e: any) {
    check('manager NÃO pode escalar role pra owner', true, 'bloqueado por RLS', 'high')
  }

  await c.query('ROLLBACK')

  // ──────────────────────────────────────────────────────────────────
  // SUMÁRIO
  // ──────────────────────────────────────────────────────────────────
  console.log('\n━━━ SUMÁRIO ━━━\n')
  const failed = results.filter(r => !r.ok)
  const high = failed.filter(r => r.severity === 'high')
  const med = failed.filter(r => r.severity === 'med' || !r.severity)
  const low = failed.filter(r => r.severity === 'low')

  console.log(`Total: ${results.length} checks`)
  console.log(`  ✅ Passou: ${results.length - failed.length}`)
  console.log(`  ❌ Falhou: ${failed.length}`)
  if (high.length > 0) {
    console.log(`\n🔴 HIGH severity (${high.length}):`)
    high.forEach(r => console.log(`     ✗ ${r.name} · ${r.detail || ''}`))
  }
  if (med.length > 0) {
    console.log(`\n🟡 MEDIUM (${med.length}):`)
    med.forEach(r => console.log(`     ✗ ${r.name} · ${r.detail || ''}`))
  }
  if (low.length > 0) {
    console.log(`\n⚪ LOW (${low.length}):`)
    low.forEach(r => console.log(`     ✗ ${r.name} · ${r.detail || ''}`))
  }

  if (failed.length === 0) {
    console.log(`\n✅ SISTEMA SAUDÁVEL · ${results.length} checks verdes`)
  } else if (high.length === 0) {
    console.log(`\n🟡 OK PRA TESTAR · sem falhas críticas (${med.length + low.length} avisos)`)
  } else {
    console.log(`\n❌ ATENÇÃO · ${high.length} falhas críticas precisam ser resolvidas`)
    process.exitCode = 1
  }

  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
