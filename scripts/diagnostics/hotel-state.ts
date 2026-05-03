/**
 * Estado atual do hotel hc-demo-01 — quartos, ocupação hoje, fluxos ativos.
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

  console.log('🏨 ESTADO ATUAL · hc-demo-01\n')

  const rooms = await c.query(`SELECT COUNT(*)::int AS c FROM rooms WHERE property_id = 'hc-demo-01' AND active = true`)
  console.log(`Quartos ativos: ${rooms.rows[0].c}`)

  const types = await c.query(`SELECT id, name, default_price FROM room_types WHERE property_id = 'hc-demo-01'`)
  console.log(`Room types:`)
  types.rows.forEach((r: any) => console.log(`  ${r.id} · ${r.name} · R$ ${r.default_price}`))

  const today = await c.query(`
    SELECT
      COUNT(*) FILTER (WHERE status = 'checked_in')::int AS checked_in,
      COUNT(*) FILTER (WHERE status = 'confirmed' AND check_in_date = CURRENT_DATE)::int AS arrivals_today,
      COUNT(*) FILTER (WHERE status = 'checked_in' AND check_out_date = CURRENT_DATE)::int AS departures_today,
      COUNT(*) FILTER (WHERE status = 'confirmed' AND check_in_date BETWEEN CURRENT_DATE + 1 AND CURRENT_DATE + 14)::int AS arrivals_14d,
      COUNT(*) FILTER (WHERE status = 'confirmed' AND check_in_date > CURRENT_DATE + 14)::int AS arrivals_far,
      COUNT(*) FILTER (WHERE status = 'tentative')::int AS tentative,
      COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
      COUNT(*) FILTER (WHERE status = 'no_show')::int AS no_show,
      COUNT(*) FILTER (WHERE status = 'checked_out')::int AS checked_out
    FROM reservations WHERE property_id = 'hc-demo-01'
  `)
  console.log(`\nReservas (estados):`)
  for (const [k, v] of Object.entries(today.rows[0])) {
    console.log(`  ${k.padEnd(20)} ${v}`)
  }

  // Em casa que ocupam quarto agora
  const inHouse = await c.query(`
    SELECT r.id, r.confirmation_code, r.check_in_date, r.check_out_date,
           ri.room_id, rm.number AS room_number, g.full_name
    FROM reservations r
    JOIN reservation_items ri ON ri.reservation_id = r.id
    LEFT JOIN rooms rm ON rm.id = ri.room_id
    LEFT JOIN hotel_guests g ON g.id = r.primary_guest_id
    WHERE r.property_id = 'hc-demo-01'
      AND r.status = 'checked_in'
      AND ri.check_in_date <= CURRENT_DATE
      AND ri.check_out_date > CURRENT_DATE
    ORDER BY ri.room_id
  `)
  console.log(`\nIn-house AGORA: ${inHouse.rows.length}`)
  inHouse.rows.forEach((r: any) =>
    console.log(`  ${r.confirmation_code} · qto ${r.room_number || 'sem'} · ${r.full_name} · ${r.check_in_date.toISOString().slice(0,10)} → ${r.check_out_date.toISOString().slice(0,10)}`))

  // Folios abertos
  const openFolios = await c.query(`
    SELECT COUNT(*)::int AS c, COALESCE(SUM(balance), 0)::numeric AS total_balance
    FROM folios WHERE property_id = 'hc-demo-01' AND status = 'open'
  `)
  console.log(`\nFolios abertos: ${openFolios.rows[0].c} · saldo total R$ ${openFolios.rows[0].total_balance}`)

  // F&B comandas
  const fbOrders = await c.query(`
    SELECT
      COUNT(*) FILTER (WHERE status IN ('open','sent_to_kitchen','partially_served','served'))::int AS active,
      COUNT(*) FILTER (WHERE status = 'closed' AND closed_at::date = CURRENT_DATE)::int AS closed_today
    FROM fb_orders WHERE property_id = 'hc-demo-01'
  `)
  console.log(`\nF&B: ${fbOrders.rows[0].active} comandas ABERTAS · ${fbOrders.rows[0].closed_today} fechadas hoje`)

  // Spa hoje
  const spaToday = await c.query(`
    SELECT COUNT(*)::int AS c FROM spa_appointments
    WHERE property_id = 'hc-demo-01' AND scheduled_at::date = CURRENT_DATE
  `)
  console.log(`Spa: ${spaToday.rows[0].c} agendamentos hoje`)

  // Mobius
  const mobToday = await c.query(`
    SELECT
      COUNT(*) FILTER (WHERE status IN ('pending','matching','assigned'))::int AS pending,
      COUNT(*) FILTER (WHERE status = 'completed' AND created_at::date = CURRENT_DATE)::int AS completed_today
    FROM mob_ride_requests WHERE operator_id = 'hc-demo-01'
  `)
  console.log(`Mobius: ${mobToday.rows[0].pending} pending · ${mobToday.rows[0].completed_today} completed hoje`)

  // Housekeeping pendente
  const hk = await c.query(`
    SELECT
      COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
      COUNT(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
      COUNT(*) FILTER (WHERE status = 'completed' AND completed_at::date = CURRENT_DATE)::int AS done_today
    FROM housekeeping_tasks WHERE property_id = 'hc-demo-01'
  `)
  console.log(`Housekeeping: ${hk.rows[0].pending} pending · ${hk.rows[0].in_progress} em curso · ${hk.rows[0].done_today} concluídas hoje`)

  // Manutenção ativa
  const maint = await c.query(`
    SELECT
      COUNT(*) FILTER (WHERE status NOT IN ('completed','cancelled'))::int AS active,
      COUNT(*) FILTER (WHERE priority = 'urgent' AND status NOT IN ('completed','cancelled'))::int AS urgent
    FROM maintenance_tickets WHERE property_id = 'hc-demo-01'
  `)
  console.log(`Manutenção: ${maint.rows[0].active} ativos · ${maint.rows[0].urgent} urgentes`)

  await c.end()
}
main().catch(e => { console.error(e); process.exit(1) })
