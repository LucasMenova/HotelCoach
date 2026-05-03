/**
 * Sprint 29 diagnostic — F&B fechamento + split + transfer + lançamento no folio.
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

  console.log('🔍 Sprint 29 diagnostic — F&B fechamento + split + transfer\n')

  // 1. Coluna paid_amount
  const col = await client.query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM information_schema.columns
     WHERE table_name = 'fb_orders' AND column_name = 'paid_amount') AS exists`
  )
  check('fb_orders.paid_amount existe', col.rows[0]?.exists === true)

  // 2. Tabela fb_order_payments
  const tbl = await client.query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM information_schema.tables
     WHERE table_name = 'fb_order_payments') AS exists`
  )
  check('fb_order_payments existe', tbl.rows[0]?.exists === true)

  const rls = await client.query<{ rls: boolean }>(
    `SELECT relrowsecurity AS rls FROM pg_class WHERE relname = 'fb_order_payments'`
  )
  check('RLS ativo fb_order_payments', rls.rows[0]?.rls === true)

  // 3. RPCs novas
  for (const name of [
    'fb_active_reservations',
    'fb_register_payment',
    'fb_close_order',
    'fb_transfer_table',
    'fb_link_reservation',
    'fb_mark_table_clean',
  ]) {
    const q = await client.query<{ args: string }>(
      `SELECT pg_get_function_identity_arguments(p.oid) AS args
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [name]
    )
    check(`RPC ${name}`, q.rows.length > 0)
  }

  // 4. Seed: comanda demo-005 ficou com paid_amount = total (charge_to_room)
  const demo5 = await client.query<{ paid: number; total: number; res: string | null }>(
    `SELECT paid_amount::numeric AS paid, total::numeric AS total, reservation_id AS res
     FROM fb_orders WHERE id = 'fb-ord-demo-005'`
  )
  const d5 = demo5.rows[0]
  check('demo-005 paid_amount = total + reservation vinculada',
    d5 && Math.abs(Number(d5.paid) - Number(d5.total)) < 0.01 && d5.res !== null,
    `paid=${d5?.paid} total=${d5?.total} res=${d5?.res}`)

  // 5. Seed: folio_item criado pra demo-005
  const fi = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM folio_items
     WHERE id = 'fi-seed-fb-005' AND kind = 'food_beverage'`
  )
  check('folio_item food_beverage criado pra demo-005',
    fi.rows[0]?.count === 1, `count=${fi.rows[0]?.count}`)

  // 6. Seed: payment registrado pra demo-004 (cartão)
  const pay4 = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM fb_order_payments
     WHERE order_id = 'fb-ord-demo-004' AND method = 'card_credit'`
  )
  check('payment cartão registrado pra demo-004',
    pay4.rows[0]?.count === 1, `count=${pay4.rows[0]?.count}`)

  // 7. Test fluxo autenticado — abrir comanda walk-in + adicionar item + fechar PIX
  await client.query('BEGIN')
  await client.query(`SET LOCAL ROLE authenticated`)
  await client.query(`SET LOCAL "request.jwt.claim.sub" = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'`)

  // 7a. fb_active_reservations retorna lista
  const reservs = await client.query<{ r: any }>(
    `SELECT fb_active_reservations(NULL) AS r`
  )
  check('fb_active_reservations retorna ok',
    reservs.rows[0]?.r?.ok === true,
    `count=${reservs.rows[0]?.r?.reservations?.length ?? 0}`)

  // 7b. Abrir comanda + adicionar item + tentar fechar
  await client.query(`UPDATE fb_tables SET status = 'free' WHERE id = 'fb-tbl-lume-06'`)
  const open = await client.query<{ r: any }>(
    `SELECT fb_open_order('fb-tbl-lume-06', 2, 'Teste diag', NULL, 'pf-fb-rafael') AS r`
  )
  const orderId = open.rows[0]?.r?.order_id as string | undefined
  check('fb_open_order cria comanda em mesa livre',
    open.rows[0]?.r?.ok === true && !!orderId)

  if (orderId) {
    const add = await client.query<{ r: any }>(
      `SELECT fb_add_item($1, 'fb-itm-lume-burrata', 1, NULL) AS r`, [orderId]
    )
    check('fb_add_item adiciona item', add.rows[0]?.r?.ok === true)

    // Pagar com Pix (não toca folio)
    const pay = await client.query<{ r: any }>(
      `SELECT fb_register_payment($1, 85.80, 'pix', NULL, NULL, 'TXN-DIAG-123', NULL) AS r`,
      [orderId]
    )
    check('fb_register_payment Pix quita comanda',
      pay.rows[0]?.r?.ok === true && pay.rows[0]?.r?.order_closed === true,
      `closed=${pay.rows[0]?.r?.order_closed}`)

    // Mesa deve ter virado dirty
    const tbl6 = await client.query<{ status: string }>(
      `SELECT status FROM fb_tables WHERE id = 'fb-tbl-lume-06'`
    )
    check('mesa fica dirty após fechamento',
      tbl6.rows[0]?.status === 'dirty', `status=${tbl6.rows[0]?.status}`)

    // Liberar mesa
    const clean = await client.query<{ r: any }>(
      `SELECT fb_mark_table_clean('fb-tbl-lume-06') AS r`
    )
    check('fb_mark_table_clean libera mesa', clean.rows[0]?.r?.ok === true)
  }

  // 7c. Charge to room: abre comanda, adiciona, lança no folio
  await client.query(`UPDATE fb_tables SET status = 'free' WHERE id = 'fb-tbl-lume-07'`)
  const open2 = await client.query<{ r: any }>(
    `SELECT fb_open_order('fb-tbl-lume-07', 2, 'Charge test', NULL, 'pf-fb-rafael') AS r`
  )
  const orderId2 = open2.rows[0]?.r?.order_id as string | undefined
  check('fb_open_order #2 ok', !!orderId2)

  if (orderId2) {
    await client.query(`SELECT fb_add_item($1, 'fb-itm-lume-risoto', 1, NULL)`, [orderId2])
    await client.query(`SELECT fb_add_item($1, 'fb-itm-lume-tiramisu', 1, NULL)`, [orderId2])

    // Pega uma reserva ativa
    const r = await client.query<{ res: string; folio: string }>(
      `SELECT r.id AS res, f.id AS folio
       FROM reservations r
       JOIN folios f ON f.reservation_id = r.id AND f.status = 'open'
       WHERE r.property_id = 'hc-demo-01' AND r.status = 'checked_in' LIMIT 1`
    )
    if (r.rows[0]?.res) {
      const folioBefore = await client.query<{ tc: number }>(
        `SELECT total_charges::numeric AS tc FROM folios WHERE id = $1`, [r.rows[0].folio]
      )
      const close = await client.query<{ r: any }>(
        `SELECT fb_close_order($1, 'charge_to_room', $2, NULL, NULL) AS r`,
        [orderId2, r.rows[0].res]
      )
      check('fb_close_order charge_to_room sucesso',
        close.rows[0]?.r?.ok === true,
        `error=${close.rows[0]?.r?.error}`)

      // Folio_item criado
      const fiNew = await client.query<{ count: number; amt: number }>(
        `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::numeric AS amt
         FROM folio_items
         WHERE folio_id = $1 AND kind = 'food_beverage'
           AND metadata->>'order_id' = $2`,
        [r.rows[0].folio, orderId2]
      )
      check('folio_item food_beverage criado com order_id em metadata',
        fiNew.rows[0]?.count === 1 && Number(fiNew.rows[0]?.amt) > 0,
        `count=${fiNew.rows[0]?.count} amt=${fiNew.rows[0]?.amt}`)

      const folioAfter = await client.query<{ tc: number }>(
        `SELECT total_charges::numeric AS tc FROM folios WHERE id = $1`, [r.rows[0].folio]
      )
      check('folio.total_charges aumentou',
        Number(folioAfter.rows[0]?.tc) > Number(folioBefore.rows[0]?.tc),
        `before=${folioBefore.rows[0]?.tc} after=${folioAfter.rows[0]?.tc}`)
    }
  }

  // 7d. Transfer table
  await client.query(`UPDATE fb_tables SET status = 'free' WHERE id = 'fb-tbl-lume-08'`)
  await client.query(`UPDATE fb_tables SET status = 'free' WHERE id = 'fb-tbl-lume-09'`)
  const open3 = await client.query<{ r: any }>(
    `SELECT fb_open_order('fb-tbl-lume-08', 2, 'Transfer test', NULL, 'pf-fb-rafael') AS r`
  )
  const orderId3 = open3.rows[0]?.r?.order_id as string
  if (orderId3) {
    const tx = await client.query<{ r: any }>(
      `SELECT fb_transfer_table($1, 'fb-tbl-lume-09') AS r`, [orderId3]
    )
    check('fb_transfer_table sucesso', tx.rows[0]?.r?.ok === true)

    const tblOld = await client.query<{ status: string }>(
      `SELECT status FROM fb_tables WHERE id = 'fb-tbl-lume-08'`
    )
    const tblNew = await client.query<{ status: string }>(
      `SELECT status FROM fb_tables WHERE id = 'fb-tbl-lume-09'`
    )
    check('mesa antiga vira dirty, nova vira occupied',
      tblOld.rows[0]?.status === 'dirty' && tblNew.rows[0]?.status === 'occupied',
      `old=${tblOld.rows[0]?.status} new=${tblNew.rows[0]?.status}`)
  }

  // 7e. Split bill: registrar 2 pagamentos parciais
  await client.query(`UPDATE fb_tables SET status = 'free' WHERE id = 'fb-tbl-lume-10'`)
  const open4 = await client.query<{ r: any }>(
    `SELECT fb_open_order('fb-tbl-lume-10', 4, 'Split test', NULL, 'pf-fb-rafael') AS r`
  )
  const orderId4 = open4.rows[0]?.r?.order_id as string
  if (orderId4) {
    await client.query(`SELECT fb_add_item($1, 'fb-itm-lume-bacalhau', 1, NULL)`, [orderId4])
    await client.query(`SELECT fb_add_item($1, 'fb-itm-lume-anchio', 1, NULL)`, [orderId4])

    const totalQ = await client.query<{ total: number }>(
      `SELECT total::numeric AS total FROM fb_orders WHERE id = $1`, [orderId4]
    )
    const total = Number(totalQ.rows[0].total)
    const half = Math.round((total / 2) * 100) / 100

    const pay1 = await client.query<{ r: any }>(
      `SELECT fb_register_payment($1, $2, 'cash', NULL, 'João', NULL, NULL) AS r`,
      [orderId4, half]
    )
    check('split #1 (50%) NÃO fecha',
      pay1.rows[0]?.r?.ok === true && pay1.rows[0]?.r?.order_closed === false,
      `closed=${pay1.rows[0]?.r?.order_closed}`)

    const pay2 = await client.query<{ r: any }>(
      `SELECT fb_register_payment($1, $2, 'card_credit', NULL, 'Maria', 'Visa **** 9999', NULL) AS r`,
      [orderId4, total - half]
    )
    check('split #2 fecha comanda',
      pay2.rows[0]?.r?.ok === true && pay2.rows[0]?.r?.order_closed === true,
      `closed=${pay2.rows[0]?.r?.order_closed}`)

    const payments = await client.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM fb_order_payments WHERE order_id = $1`, [orderId4]
    )
    check('split: 2 pagamentos persistidos',
      payments.rows[0]?.count === 2, `count=${payments.rows[0]?.count}`)
  }

  await client.query('ROLLBACK')

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) {
    console.log(`✅ Sprint 29 diagnóstico passou (${results.length} checks)`)
  } else {
    console.log(`❌ Sprint 29 falhou — ${failed.length}/${results.length}`)
    process.exitCode = 1
  }
  await client.end()
}

main().catch(e => { console.error(e); process.exit(1) })
