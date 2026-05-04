/**
 * Load test — simula carga alta sem afetar dados de produção.
 *
 * Cenários:
 *   1. 20 conexões simultâneas chamando manager_dashboard_v2
 *   2. 50 INSERTs concorrentes em rate_suggestion_log (escrita em massa)
 *   3. 100 SELECTs concorrentes em reservations (leitura)
 *   4. Latência p50/p95/p99 por cenário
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

function pctile(arr: number[], p: number): number {
  if (arr.length === 0) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  const idx = Math.min(Math.floor(p * sorted.length), sorted.length - 1)
  return sorted[idx]
}

async function main() {
  const { Pool } = await import('pg')
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    max: 25, // mais que 20 pra não saturar
  })

  console.log('━━━ Load test (escala média — sem persistir) ━━━\n')

  // ─── 1. 20 dashboards concorrentes ────────────────────────────────
  console.log('1. manager_dashboard_v2 × 20 concorrente')
  {
    const lat: number[] = []
    const errors: string[] = []
    const tasks = Array.from({ length: 20 }, async () => {
      const t0 = Date.now()
      try {
        await pool.query(`SELECT manager_dashboard_v2($1) AS r`, ['hc-demo-01'])
        lat.push(Date.now() - t0)
      } catch (e: any) {
        errors.push(e.message.substring(0, 60))
      }
    })
    const overall0 = Date.now()
    await Promise.all(tasks)
    const overall = Date.now() - overall0
    console.log(`   ${lat.length}/20 ok · errors=${errors.length}`)
    console.log(`   p50=${pctile(lat, 0.5)}ms · p95=${pctile(lat, 0.95)}ms · max=${Math.max(...lat, 0)}ms`)
    console.log(`   total walltime=${overall}ms (${(20 / (overall / 1000)).toFixed(1)} req/s)`)
    if (errors.length > 0) console.log(`   1ª err: ${errors[0]}`)
  }

  // ─── 2. 50 SELECTs em reservations ────────────────────────────────
  console.log('\n2. SELECT × 50 reservations concurrent')
  {
    const lat: number[] = []
    const tasks = Array.from({ length: 50 }, async () => {
      const t0 = Date.now()
      await pool.query(`
        SELECT id, status, check_in_date, total_amount FROM reservations
         WHERE property_id='hc-demo-01' AND status='confirmed'
         ORDER BY check_in_date LIMIT 20
      `)
      lat.push(Date.now() - t0)
    })
    const overall0 = Date.now()
    await Promise.all(tasks)
    const overall = Date.now() - overall0
    console.log(`   ${lat.length}/50 ok`)
    console.log(`   p50=${pctile(lat, 0.5)}ms · p95=${pctile(lat, 0.95)}ms · p99=${pctile(lat, 0.99)}ms`)
    console.log(`   total walltime=${overall}ms (${(50 / (overall / 1000)).toFixed(1)} req/s)`)
  }

  // ─── 3. 100 SELECTs distribuidos em diferentes tabelas ───────────
  console.log('\n3. Mix de 100 queries (leitura)')
  {
    const lat: number[] = []
    const queries = [
      () => pool.query(`SELECT * FROM rooms WHERE property_id='hc-demo-01' LIMIT 30`),
      () => pool.query(`SELECT * FROM hotel_guests WHERE property_id='hc-demo-01' LIMIT 50`),
      () => pool.query(`SELECT * FROM folios WHERE property_id='hc-demo-01' AND status='open' LIMIT 30`),
      () => pool.query(`SELECT * FROM maintenance_tickets WHERE property_id='hc-demo-01' AND status NOT IN ('completed') LIMIT 20`),
      () => pool.query(`SELECT * FROM fb_orders WHERE property_id='hc-demo-01' AND status='open' LIMIT 20`),
    ]
    const tasks = Array.from({ length: 100 }, async (_, i) => {
      const fn = queries[i % queries.length]
      const t0 = Date.now()
      await fn()
      lat.push(Date.now() - t0)
    })
    const overall0 = Date.now()
    await Promise.all(tasks)
    const overall = Date.now() - overall0
    console.log(`   ${lat.length}/100 ok`)
    console.log(`   p50=${pctile(lat, 0.5)}ms · p95=${pctile(lat, 0.95)}ms · p99=${pctile(lat, 0.99)}ms · max=${Math.max(...lat)}ms`)
    console.log(`   total walltime=${overall}ms (${(100 / (overall / 1000)).toFixed(1)} req/s)`)
  }

  // ─── 4. INSERT-DELETE concorrente em rate_suggestion_log ─────────
  // Usa transação rollback no final pra não poluir o banco
  console.log('\n4. INSERT × 50 rate_suggestion_log (rollback)')
  {
    const c2 = await pool.connect()
    await c2.query('BEGIN')
    try {
      const lat: number[] = []
      const tasks = Array.from({ length: 50 }, async (_, i) => {
        const t0 = Date.now()
        try {
          await c2.query(`
            INSERT INTO rate_suggestion_log
              (id, property_id, rate_date, room_type_id, previous_price, suggested_price, decision)
            VALUES
              ($1, 'hc-demo-01', CURRENT_DATE + ($2)::int, 'rt-std', 100, 110, 'pending')
          `, [`rsl-load-${Date.now()}-${i}`, i])
          lat.push(Date.now() - t0)
        } catch {
          // ignore concurrent conflicts
        }
      })
      // Esses são serializados pq usam mesma conexão, mas
      // medem latência por insert.
      for (const t of tasks) await t
      console.log(`   ${lat.length}/50 ok (mesma conexão, sequencial)`)
      console.log(`   p50=${pctile(lat, 0.5)}ms · p95=${pctile(lat, 0.95)}ms`)
    } finally {
      await c2.query('ROLLBACK')
      c2.release()
    }
  }

  // ─── 5. Sustained ─ 30s loop pra detectar memory leak / connection pool bug ──
  console.log('\n5. Sustained: queries em rajada por 10s')
  {
    const lat: number[] = []
    const errors: string[] = []
    const start = Date.now()
    const deadline = start + 10_000
    let count = 0
    while (Date.now() < deadline) {
      const batch = Array.from({ length: 10 }, async () => {
        const t0 = Date.now()
        try {
          await pool.query(`SELECT 1`)
          lat.push(Date.now() - t0)
          count++
        } catch (e: any) {
          errors.push(e.message)
        }
      })
      await Promise.all(batch)
    }
    const total = Date.now() - start
    console.log(`   ${count} queries em ${total}ms (${(count / (total / 1000)).toFixed(0)} req/s)`)
    console.log(`   p50=${pctile(lat, 0.5)}ms · p95=${pctile(lat, 0.95)}ms · errors=${errors.length}`)
  }

  await pool.end()
  console.log('\n━━━ Load test concluído ━━━')
}

main().catch(e => { console.error(e); process.exit(1) })
