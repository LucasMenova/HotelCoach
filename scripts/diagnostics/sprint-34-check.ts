/**
 * Sprint 34 diagnostic — Möbius core (mobilidade urbana).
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
  console.log('🔍 Sprint 34 diagnostic — Möbius mobility\n')

  // Tabelas
  for (const t of [
    'mob_drivers','mob_vehicles','mob_zones','mob_pricing_config','mob_tour_packages',
    'mob_ride_requests','mob_ride_assignments','mob_rides','mob_ride_locations','mob_ratings'
  ]) {
    const q = await client.query<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1) AS exists`, [t]
    )
    check(`Tabela ${t}`, q.rows[0]?.exists === true)
  }

  // RLS
  for (const t of ['mob_drivers','mob_vehicles','mob_zones','mob_pricing_config',
    'mob_tour_packages','mob_ride_requests','mob_rides','mob_ratings']) {
    const q = await client.query<{ rls: boolean }>(
      `SELECT relrowsecurity AS rls FROM pg_class WHERE relname = $1`, [t]
    )
    check(`RLS ${t}`, q.rows[0]?.rls === true)
  }

  // Seed
  const drv = await client.query<{ count: number; appr: number }>(
    `SELECT COUNT(*)::int AS count,
            COUNT(*) FILTER (WHERE kyc_status = 'approved')::int AS appr
     FROM mob_drivers WHERE operator_id = 'hc-demo-01'`
  )
  check('5 motoristas seedados (3 aprovados)',
    drv.rows[0]?.count === 5 && drv.rows[0]?.appr === 3,
    `total=${drv.rows[0]?.count} approved=${drv.rows[0]?.appr}`)

  const veh = await client.query<{ count: number; hotel: number }>(
    `SELECT COUNT(*)::int AS count,
            COUNT(*) FILTER (WHERE is_hotel_owned = true)::int AS hotel
     FROM mob_vehicles WHERE operator_id = 'hc-demo-01'`
  )
  check('7 veículos seedados (1 do hotel)',
    veh.rows[0]?.count === 7 && veh.rows[0]?.hotel === 1,
    `total=${veh.rows[0]?.count} hotel=${veh.rows[0]?.hotel}`)

  const zones = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM mob_zones WHERE operator_id = 'hc-demo-01'`
  )
  check('6 zonas seedadas', zones.rows[0]?.count === 6, `count=${zones.rows[0]?.count}`)

  const tours = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM mob_tour_packages WHERE operator_id = 'hc-demo-01'`
  )
  check('4 passeios signature seedados', tours.rows[0]?.count === 4, `count=${tours.rows[0]?.count}`)

  const cfg = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM mob_pricing_config WHERE operator_id = 'hc-demo-01'`
  )
  check('pricing config existe', cfg.rows[0]?.count === 1)

  const rides = await client.query<{ count: number; complete: number }>(
    `SELECT COUNT(*)::int AS count,
            COUNT(*) FILTER (WHERE status = 'completed')::int AS complete
     FROM mob_rides WHERE operator_id = 'hc-demo-01'`
  )
  check('5 corridas seedadas (4 completed)',
    rides.rows[0]?.count === 5 && rides.rows[0]?.complete === 4,
    `total=${rides.rows[0]?.count} completed=${rides.rows[0]?.complete}`)

  const requests = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM mob_ride_requests WHERE operator_id = 'hc-demo-01'`
  )
  check('8 ride_requests seedadas', requests.rows[0]?.count === 8, `count=${requests.rows[0]?.count}`)

  // RPCs
  for (const r of ['mob_get_pricing_config','mob_update_pricing_config','mob_calc_fare',
                   'mob_list_drivers','mob_create_driver','mob_kyc_decision',
                   'mob_create_vehicle','mob_list_tour_packages','mob_create_tour_package',
                   'mob_manager_dashboard','mob_list_rides','mob_list_pending_requests']) {
    const q = await client.query(
      `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = $1`, [r]
    )
    check(`RPC ${r}`, q.rows.length > 0)
  }

  // Auth tests
  await client.query('BEGIN')
  await client.query(`SET LOCAL ROLE authenticated`)
  await client.query(`SET LOCAL "request.jwt.claim.sub" = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'`)

  const dash = await client.query<{ r: any }>(`SELECT mob_manager_dashboard() AS r`)
  check('mob_manager_dashboard ok',
    dash.rows[0]?.r?.ok === true && dash.rows[0]?.r?.drivers_total === 5,
    `drivers=${dash.rows[0]?.r?.drivers_total} approved=${dash.rows[0]?.r?.drivers_approved} active_rides=${dash.rows[0]?.r?.active_rides}`)

  const fareStd = await client.query<{ r: any }>(
    `SELECT mob_calc_fare('standard', 10, 20) AS r`
  )
  check('mob_calc_fare Standard 10km/20min retorna total',
    fareStd.rows[0]?.r?.ok === true && Number(fareStd.rows[0]?.r?.total) > 0,
    `total=${fareStd.rows[0]?.r?.total} subtotal=${fareStd.rows[0]?.r?.subtotal} surge=${fareStd.rows[0]?.r?.surge_multiplier}`)

  const fareLux = await client.query<{ r: any }>(
    `SELECT mob_calc_fare('luxury', 30, 60) AS r`
  )
  check('mob_calc_fare Luxury 30km/60min > Standard',
    Number(fareLux.rows[0]?.r?.total) > Number(fareStd.rows[0]?.r?.total),
    `lux=${fareLux.rows[0]?.r?.total} std=${fareStd.rows[0]?.r?.total}`)

  // mínimo aplicado
  const fareMinim = await client.query<{ r: any }>(
    `SELECT mob_calc_fare('standard', 1, 2) AS r`
  )
  check('mob_calc_fare aplica fare mínimo',
    Number(fareMinim.rows[0]?.r?.total) === Number(fareMinim.rows[0]?.r?.min_fare),
    `total=${fareMinim.rows[0]?.r?.total} min=${fareMinim.rows[0]?.r?.min_fare}`)

  // hora noturna
  const fareNight = await client.query<{ r: any }>(
    `SELECT mob_calc_fare('standard', 10, 20, (CURRENT_DATE + interval '1 day' + interval '2 hours')::timestamptz) AS r`
  )
  check('mob_calc_fare detecta hora noturna',
    Number(fareNight.rows[0]?.r?.night_pct) > 0,
    `night_pct=${fareNight.rows[0]?.r?.night_pct}%`)

  const drvList = await client.query<{ r: any }>(`SELECT mob_list_drivers(NULL) AS r`)
  check('mob_list_drivers retorna 5',
    Array.isArray(drvList.rows[0]?.r?.drivers) && drvList.rows[0].r.drivers.length === 5,
    `len=${drvList.rows[0]?.r?.drivers?.length}`)

  const tourList = await client.query<{ r: any }>(`SELECT mob_list_tour_packages() AS r`)
  check('mob_list_tour_packages retorna 4',
    Array.isArray(tourList.rows[0]?.r?.packages) && tourList.rows[0].r.packages.length === 4)

  // Update pricing config
  const upd = await client.query<{ r: any }>(
    `SELECT mob_update_pricing_config('{"base_standard": 12.50, "mobius_fee_pct": 5.00}'::jsonb) AS r`
  )
  check('mob_update_pricing_config aplica patch', upd.rows[0]?.r?.ok === true)

  const cfgAfter = await client.query<{ r: any }>(`SELECT mob_get_pricing_config() AS r`)
  check('config após update reflete novos valores',
    Number(cfgAfter.rows[0]?.r?.config?.base_standard) === 12.50 &&
    Number(cfgAfter.rows[0]?.r?.config?.mobius_fee_pct) === 5.00,
    `base=${cfgAfter.rows[0]?.r?.config?.base_standard} fee=${cfgAfter.rows[0]?.r?.config?.mobius_fee_pct}`)

  // Pending requests RPC
  const pend = await client.query<{ r: any }>(`SELECT mob_list_pending_requests() AS r`)
  check('mob_list_pending_requests retorna >= 2',
    Array.isArray(pend.rows[0]?.r?.requests) && pend.rows[0].r.requests.length >= 2,
    `len=${pend.rows[0]?.r?.requests?.length}`)

  // Criar driver + KYC approve
  const create = await client.query<{ r: any }>(
    `SELECT mob_create_driver('Diag Driver', '99988877766', '04999888777', 'D',
      (CURRENT_DATE + interval '2 years')::date, '+5511999990000',
      'diag@drivers.com', 'Diag bio') AS r`
  )
  const newId = create.rows[0]?.r?.driver_id as string
  check('mob_create_driver cria com kyc_status=pending', !!newId)

  if (newId) {
    const dStatus = await client.query<{ kyc: string }>(
      `SELECT kyc_status AS kyc FROM mob_drivers WHERE id = $1`, [newId]
    )
    check('novo motorista entra como pending',
      dStatus.rows[0]?.kyc === 'pending', `status=${dStatus.rows[0]?.kyc}`)

    const kyc = await client.query<{ r: any }>(
      `SELECT mob_kyc_decision($1, 'approved', NULL) AS r`, [newId]
    )
    check('mob_kyc_decision approved ok', kyc.rows[0]?.r?.ok === true)

    const dAfter = await client.query<{ kyc: string }>(
      `SELECT kyc_status AS kyc FROM mob_drivers WHERE id = $1`, [newId]
    )
    check('motorista aprovado',
      dAfter.rows[0]?.kyc === 'approved', `status=${dAfter.rows[0]?.kyc}`)
  }

  await client.query('ROLLBACK')

  console.log()
  const failed = results.filter(r => !r.ok)
  if (failed.length === 0) console.log(`✅ Sprint 34 passou (${results.length} checks)`)
  else { console.log(`❌ Sprint 34 falhou — ${failed.length}/${results.length}`); process.exitCode = 1 }
  await client.end()
}
main().catch(e => { console.error(e); process.exit(1) })
