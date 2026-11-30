/**
 * Sprint 33 diagnostic — Spa booking.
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
  console.log('🔍 Sprint 33 diagnostic — Spa booking\n')

  for (const t of ['spa_treatments', 'spa_therapists', 'spa_appointments']) {
    const q = await client.query<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1) AS exists`, [t]
    )
    check(`Tabela ${t}`, q.rows[0]?.exists === true)
  }
  for (const t of ['spa_treatments', 'spa_therapists', 'spa_appointments']) {
    const q = await client.query<{ rls: boolean }>(
      `SELECT relrowsecurity AS rls FROM pg_class WHERE relname = $1`, [t]
    )
    check(`RLS ${t}`, q.rows[0]?.rls === true)
  }

  // Seed
  const trts = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM spa_treatments WHERE property_id = 'hc-demo-01'`
  )
  check('8 tratamentos seedados', trts.rows[0]?.count === 8, `count=${trts.rows[0]?.count}`)

  const sig = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM spa_treatments WHERE is_signature = true`
  )
  check('2 signature (Pedras + Mobius Hotel)', sig.rows[0]?.count === 2, `count=${sig.rows[0]?.count}`)

  const ths = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM spa_therapists WHERE property_id = 'hc-demo-01'`
  )
  check('3 terapeutas seedados', ths.rows[0]?.count === 3, `count=${ths.rows[0]?.count}`)

  const apps = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM spa_appointments WHERE property_id = 'hc-demo-01'`
  )
  check('12 agendamentos seedados', apps.rows[0]?.count === 12, `count=${apps.rows[0]?.count}`)

  // RPCs
  for (const r of ['spa_list_treatments','spa_list_therapists','spa_check_availability',
                   'spa_create_appointment','spa_complete_appointment','spa_cancel_appointment',
                   'spa_list_appointments','spa_dashboard']) {
    const q = await client.query(
      `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [r]
    )
    check(`RPC ${r}`, q.rows.length > 0)
  }

  // Auth
  await client.query('BEGIN')
  await client.query(`SET LOCAL ROLE authenticated`)
  await client.query(`SET LOCAL "request.jwt.claim.sub" = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'`)

  const dash = await client.query<{ r: any }>(`SELECT spa_dashboard(30) AS r`)
  check('spa_dashboard ok',
    dash.rows[0]?.r?.ok === true && dash.rows[0]?.r?.completed_30d >= 3,
    `completed=${dash.rows[0]?.r?.completed_30d} rev=${dash.rows[0]?.r?.revenue_30d} comm=${dash.rows[0]?.r?.commission_30d}`)

  const trtList = await client.query<{ r: any }>(`SELECT spa_list_treatments() AS r`)
  check('spa_list_treatments retorna 8',
    Array.isArray(trtList.rows[0]?.r?.treatments) && trtList.rows[0].r.treatments.length === 8,
    `len=${trtList.rows[0]?.r?.treatments?.length}`)

  const thList = await client.query<{ r: any }>(`SELECT spa_list_therapists() AS r`)
  check('spa_list_therapists retorna 3',
    Array.isArray(thList.rows[0]?.r?.therapists) && thList.rows[0].r.therapists.length === 3)

  // Criar agendamento + completar com charge_to_room
  const create = await client.query<{ r: any }>(
    `SELECT spa_create_appointment('spa-trt-relax',
      (CURRENT_DATE + 10 + interval '14 hours')::timestamptz,
      'Diag teste', 'pf-spa-felipe',
      (SELECT id FROM reservations WHERE property_id = 'hc-demo-01' AND status = 'checked_in' LIMIT 1),
      NULL, NULL, NULL) AS r`
  )
  const appId = create.rows[0]?.r?.appointment_id as string
  check('spa_create_appointment ok com reserva', !!appId)

  // Conflito de horário
  const conf = await client.query<{ r: any }>(
    `SELECT spa_create_appointment('spa-trt-relax',
      (CURRENT_DATE + 10 + interval '14 hours 30 minutes')::timestamptz,
      'Diag conflito', 'pf-spa-felipe', NULL, NULL, NULL, NULL) AS r`
  )
  check('spa_create_appointment detecta conflito',
    conf.rows[0]?.r?.error === 'therapist_conflict')

  if (appId) {
    // Completar com charge_to_room → cria folio_item
    const folioBefore = await client.query<{ tc: number }>(
      `SELECT total_charges::numeric AS tc FROM folios f
       JOIN spa_appointments a ON a.reservation_id = f.reservation_id
       WHERE a.id = $1 AND f.status = 'open' LIMIT 1`, [appId]
    )

    const comp = await client.query<{ r: any }>(
      `SELECT spa_complete_appointment($1, 'charge_to_room') AS r`, [appId]
    )
    check('spa_complete_appointment charge_to_room ok',
      comp.rows[0]?.r?.ok === true && !!comp.rows[0]?.r?.folio_item_id,
      `folio_item=${comp.rows[0]?.r?.folio_item_id}`)

    // Verificar folio_item criado com kind=service
    const fi = await client.query<{ count: number; amt: number }>(
      `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::numeric AS amt
       FROM folio_items WHERE id = $1 AND kind = 'service'`,
      [comp.rows[0]?.r?.folio_item_id]
    )
    check('folio_item kind=service criado',
      fi.rows[0]?.count === 1 && Number(fi.rows[0]?.amt) === 280,
      `amt=${fi.rows[0]?.amt}`)

    const folioAfter = await client.query<{ tc: number }>(
      `SELECT total_charges::numeric AS tc FROM folios f
       JOIN spa_appointments a ON a.reservation_id = f.reservation_id
       WHERE a.id = $1 LIMIT 1`, [appId]
    )
    check('folio.total_charges aumentou em 280',
      Number(folioAfter.rows[0]?.tc) - Number(folioBefore.rows[0]?.tc || 0) === 280,
      `before=${folioBefore.rows[0]?.tc} after=${folioAfter.rows[0]?.tc}`)

    // Idempotência: tentar completar de novo
    const compAgain = await client.query<{ r: any }>(
      `SELECT spa_complete_appointment($1, 'cash') AS r`, [appId]
    )
    check('spa_complete_appointment já completado retorna erro',
      compAgain.rows[0]?.r?.error === 'already_completed')
  }

  // Cancelar outro
  const create2 = await client.query<{ r: any }>(
    `SELECT spa_create_appointment('spa-trt-facial',
      (CURRENT_DATE + 12 + interval '11 hours')::timestamptz,
      'Diag cancel', 'pf-spa-carolina', NULL, NULL, NULL, NULL) AS r`
  )
  const appId2 = create2.rows[0]?.r?.appointment_id as string
  if (appId2) {
    const can = await client.query<{ r: any }>(
      `SELECT spa_cancel_appointment($1, 'teste cancelamento') AS r`, [appId2]
    )
    check('spa_cancel_appointment ok', can.rows[0]?.r?.ok === true)
  }

  await client.query('ROLLBACK')

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) console.log(`✅ Sprint 33 passou (${results.length} checks)`)
  else { console.log(`❌ Sprint 33 falhou — ${failed.length}/${results.length}`); process.exitCode = 1 }
  await client.end()
}
main().catch(e => { console.error(e); process.exit(1) })
