/**
 * Sprint 28 diagnostic — POS F&B parte 1.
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

  console.log('🔍 Sprint 28 diagnostic — POS F&B parte 1\n')

  // 1. Tabelas criadas
  for (const name of ['fb_outlets', 'fb_tables', 'fb_categories', 'fb_menu_items', 'fb_orders', 'fb_order_items']) {
    const q = await client.query<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1) AS exists`, [name]
    )
    check(`Tabela ${name}`, q.rows[0]?.exists === true)
  }

  // 2. RLS ativo em todas
  for (const name of ['fb_outlets', 'fb_tables', 'fb_categories', 'fb_menu_items', 'fb_orders', 'fb_order_items']) {
    const q = await client.query<{ rls: boolean }>(
      `SELECT relrowsecurity AS rls FROM pg_class WHERE relname = $1`, [name]
    )
    check(`RLS ativo ${name}`, q.rows[0]?.rls === true)
  }

  // 3. Outlets seedados
  const outlets = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM fb_outlets WHERE property_id = 'hc-demo-01'`
  )
  check('2 outlets em hc-demo-01 (Lume + Mirante)',
    outlets.rows[0]?.count === 2, `count=${outlets.rows[0]?.count}`)

  // 4. Mesas seedadas
  const tables = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM fb_tables WHERE property_id = 'hc-demo-01'`
  )
  check('18 mesas (12 Lume + 6 Mirante)',
    tables.rows[0]?.count === 18, `count=${tables.rows[0]?.count}`)

  // 5. Cardápio seedado
  const menu = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM fb_menu_items WHERE property_id = 'hc-demo-01'`
  )
  check('cardápio com >= 30 itens',
    (menu.rows[0]?.count ?? 0) >= 30, `count=${menu.rows[0]?.count}`)

  // 6. Categorias
  const cats = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM fb_categories WHERE property_id = 'hc-demo-01'`
  )
  check('8 categorias', cats.rows[0]?.count === 8, `count=${cats.rows[0]?.count}`)

  // 7. Garçons
  const waiters = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM profiles
     WHERE staff_role IN ('waiter','bartender') AND property_id = 'hc-demo-01'`
  )
  check('3 garçons/bartender seedados',
    waiters.rows[0]?.count === 3, `count=${waiters.rows[0]?.count}`)

  // 8. Comandas demo
  const orders = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM fb_orders WHERE id LIKE 'fb-ord-demo-%'`
  )
  check('5 comandas demo seedadas',
    orders.rows[0]?.count === 5, `count=${orders.rows[0]?.count}`)

  // 9. Trigger de recalc funciona (totals batem)
  const recalc = await client.query<{ ord: string; subtotal: number; svc: number; total: number }>(
    `SELECT id AS ord, subtotal::numeric AS subtotal, service_charge::numeric AS svc, total::numeric AS total
     FROM fb_orders WHERE id = 'fb-ord-demo-001'`
  )
  const row = recalc.rows[0]
  // Comanda 1: 78 + 88 + 168 + 98 + 380 = 812; svc 10% = 81.20; total = 893.20
  const expected = Math.round((78 + 88 + 168 + 98 + 380) * 100) / 100
  check('totais comanda 001 corretos (trigger recalc)',
    Math.abs(Number(row?.subtotal ?? 0) - expected) < 0.01,
    `subtotal=${row?.subtotal} expected=${expected}`)

  // 10. RPCs existem
  for (const name of [
    'fb_list_outlets', 'fb_list_tables', 'fb_get_menu',
    'fb_open_order', 'fb_add_item', 'fb_remove_item',
    'fb_send_to_kitchen', 'fb_mark_item_status',
    'fb_get_order', 'fb_outlet_dashboard', 'fb_list_open_orders',
  ]) {
    const q = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(p.oid) AS args
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [name]
    )
    check(`RPC ${name}`, q.rows.length > 0)
  }

  // 11. RPCs autenticado funcionam
  await client.query('BEGIN')
  await client.query(`SET LOCAL ROLE authenticated`)
  await client.query(`SET LOCAL "request.jwt.claim.sub" = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'`)

  const dash = await client.query<{ r: any }>(
    `SELECT fb_outlet_dashboard('fb-out-lume') AS r`
  )
  check('fb_outlet_dashboard retorna ok',
    dash.rows[0]?.r?.ok === true,
    `tables_total=${dash.rows[0]?.r?.tables_total} open_orders=${dash.rows[0]?.r?.open_orders}`)

  const list = await client.query<{ r: any }>(
    `SELECT fb_list_outlets() AS r`
  )
  check('fb_list_outlets retorna 2 outlets',
    Array.isArray(list.rows[0]?.r?.outlets) && list.rows[0]?.r?.outlets?.length === 2,
    `len=${list.rows[0]?.r?.outlets?.length}`)

  const tablesRpc = await client.query<{ r: any }>(
    `SELECT fb_list_tables('fb-out-lume') AS r`
  )
  check('fb_list_tables retorna 12 mesas Lume',
    Array.isArray(tablesRpc.rows[0]?.r?.tables) && tablesRpc.rows[0]?.r?.tables?.length === 12,
    `len=${tablesRpc.rows[0]?.r?.tables?.length}`)

  const menuRpc = await client.query<{ r: any }>(
    `SELECT fb_get_menu('fb-out-lume') AS r`
  )
  check('fb_get_menu Lume retorna 4 categorias com itens',
    Array.isArray(menuRpc.rows[0]?.r?.menu) && menuRpc.rows[0]?.r?.menu?.length === 4,
    `cats=${menuRpc.rows[0]?.r?.menu?.length}`)

  const orderDetail = await client.query<{ r: any }>(
    `SELECT fb_get_order('fb-ord-demo-001') AS r`
  )
  check('fb_get_order detalha comanda 001 com 5 itens',
    orderDetail.rows[0]?.r?.ok === true &&
    Array.isArray(orderDetail.rows[0]?.r?.order?.items) &&
    orderDetail.rows[0]?.r?.order?.items?.length === 5,
    `items=${orderDetail.rows[0]?.r?.order?.items?.length}`)

  const openOrders = await client.query<{ r: any }>(
    `SELECT fb_list_open_orders('fb-out-lume') AS r`
  )
  check('fb_list_open_orders Lume retorna 2 abertas',
    Array.isArray(openOrders.rows[0]?.r?.orders) && openOrders.rows[0]?.r?.orders?.length === 2,
    `open=${openOrders.rows[0]?.r?.orders?.length}`)

  await client.query('ROLLBACK')

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 28 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 28 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
