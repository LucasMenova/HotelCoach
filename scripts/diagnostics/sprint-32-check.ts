/**
 * Sprint 32 diagnostic — MICE contratos + room blocks + faturamento.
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

const results: Array<{name: string; ok: boolean; detail?: string}> = []
function check(name: string, ok: boolean, detail?: string) {
  results.push({name, ok, detail})
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` · ${detail}` : ''}`)
}

async function main() {
  const { Client } = await import('pg')
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  await client.connect()
  console.log('🔍 Sprint 32 diagnostic — MICE contratos + room blocks + faturamento\n')

  for (const t of ['event_contracts', 'event_room_blocks', 'event_invoice_items']) {
    const q = await client.query<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1) AS exists`, [t]
    )
    check(`Tabela ${t}`, q.rows[0]?.exists === true)
  }

  for (const t of ['event_contracts', 'event_room_blocks', 'event_invoice_items']) {
    const q = await client.query<{ rls: boolean }>(
      `SELECT relrowsecurity AS rls FROM pg_class WHERE relname = $1`, [t]
    )
    check(`RLS ${t}`, q.rows[0]?.rls === true)
  }

  for (const r of ['mice_create_contract','mice_sign_contract','mice_add_room_block','mice_add_invoice_item']) {
    const q = await client.query(
      `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [r]
    )
    check(`RPC ${r}`, q.rows.length > 0)
  }

  // Seed
  const cont = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM event_contracts WHERE event_id = 'evt-demo-003' AND status = 'signed'`
  )
  check('contrato demo-003 assinado seedado', cont.rows[0]?.count === 1)

  const rb = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM event_room_blocks WHERE event_id = 'evt-demo-003'`
  )
  check('room block demo-003 seedado', rb.rows[0]?.count === 1, `count=${rb.rows[0]?.count}`)

  const inv = await client.query<{ count: number; sum: number }>(
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(total), 0)::numeric AS sum
     FROM event_invoice_items WHERE event_id = 'evt-demo-003'`
  )
  check('2 invoice items demo-003 = R$ 78k',
    inv.rows[0]?.count === 2 && Number(inv.rows[0]?.sum) === 78000,
    `count=${inv.rows[0]?.count} sum=${inv.rows[0]?.sum}`)

  // Authenticated
  await client.query('BEGIN')
  await client.query(`SET LOCAL ROLE authenticated`)
  await client.query(`SET LOCAL "request.jwt.claim.sub" = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'`)

  // Pega evento confirmed
  const ev = await client.query<{ id: string; pid: string }>(
    `SELECT id, primary_venue_id AS pid FROM events
     WHERE property_id = 'hc-demo-01' AND status = 'confirmed' LIMIT 1`
  )
  if (ev.rows[0]?.id) {
    const evId = ev.rows[0].id

    // Pega proposta aceita
    const prop = await client.query<{ id: string }>(
      `SELECT id FROM event_proposals WHERE event_id = $1 AND status = 'accepted' LIMIT 1`, [evId]
    )
    if (prop.rows[0]?.id) {
      // Cria contrato
      const cc = await client.query<{ r: any }>(
        `SELECT mice_create_contract($1, $2, 'Termos do contrato',
          '40% sinal, 60% até 7 dias antes', 'Cancelamento até 30 dias: 50%',
          'Diag Person', '12345678901') AS r`,
        [evId, prop.rows[0].id]
      )
      check('mice_create_contract com signed_by ok',
        cc.rows[0]?.r?.ok === true,
        `contract_id=${cc.rows[0]?.r?.contract_id}`)
    }

    // Add room block
    const rt = await client.query<{ id: string }>(
      `SELECT id FROM room_types WHERE property_id = 'hc-demo-01' LIMIT 1`
    )
    if (rt.rows[0]?.id) {
      const rb2 = await client.query<{ r: any }>(
        `SELECT mice_add_room_block($1, $2, 5, CURRENT_DATE + 200, CURRENT_DATE + 202, 750) AS r`,
        [evId, rt.rows[0].id]
      )
      check('mice_add_room_block calcula total = 5*2*750 = 7500',
        rb2.rows[0]?.r?.ok === true && Number(rb2.rows[0]?.r?.total) === 7500,
        `total=${rb2.rows[0]?.r?.total}`)
    }

    // Add invoice item
    const ii = await client.query<{ r: any }>(
      `SELECT mice_add_invoice_item($1, 'extra', 'Item diag', 2, 500) AS r`,
      [evId]
    )
    check('mice_add_invoice_item ok', ii.rows[0]?.r?.ok === true)

    // Verifica detalhe completo
    const detail = await client.query<{ r: any }>(
      `SELECT mice_get_event($1) AS r`, [evId]
    )
    const e = detail.rows[0]?.r?.event
    check('mice_get_event detail tem proposals + contract + room_blocks + invoice_items',
      Array.isArray(e?.proposals) && e?.contract !== null &&
      Array.isArray(e?.room_blocks) && e?.room_blocks.length >= 1 &&
      Array.isArray(e?.invoice_items) && e?.invoice_items.length >= 1)
  }

  await client.query('ROLLBACK')

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) console.log(`✅ Sprint 32 passou (${results.length} checks)`)
  else { console.log(`❌ Sprint 32 falhou — ${failed.length}/${results.length}`); process.exitCode = 1 }
  await client.end()
}
main().catch(e => { console.error(e); process.exit(1) })
