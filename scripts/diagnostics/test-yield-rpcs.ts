/**
 * Quick smoke test for Sprint 15 Yield RPCs.
 * Picks a property where the seed lives and calls each RPC.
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

async function main() {
  const { Client } = await import('pg')
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false } })
  await client.connect()

  try {
    const props = await client.query<{ id: string; name: string }>(
      'SELECT id, name FROM properties ORDER BY created_at LIMIT 5'
    )
    if (!props.rows.length) {
      console.log('Sem properties no banco — pulando teste.')
      return
    }

    for (const p of props.rows) {
      console.log(`\n→ property = ${p.name} (${p.id})`)

      const horizon = await client.query(
        `SELECT yield_horizon($1::text, $2::integer) AS r`,
        [p.id, 30]
      )
      const hr = horizon.rows[0]?.r
      console.log(
        `  yield_horizon: ok=${hr?.ok} rows=${(hr?.rows ?? []).length}`,
        hr?.ok === false ? `error=${hr?.error}` : ''
      )
      if (hr?.rows?.length > 0) {
        const sample = hr.rows.find((r: { reason: string }) => r.reason !== 'sem_dados') ?? hr.rows[0]
        console.log(`  ex: ${sample.date} ${sample.room_type_name} occ=${sample.occupancy_pct}% curr=${sample.current_price} sug=${sample.suggested_price} reason=${sample.reason}`)
      }

      const kpi = await client.query(
        `SELECT yield_kpi_summary($1::text, $2::integer) AS r`,
        [p.id, 30]
      )
      const k = kpi.rows[0]?.r
      console.log(`  yield_kpi_summary: ok=${k?.ok} occ=${k?.occupancy_pct}% adr=${k?.avg_rate} revpar=${k?.revpar}`)
    }

    console.log('\n✓ Todos os RPCs respondem')
  } catch (e) {
    console.error('✗ Erro:', e)
    process.exitCode = 1
  } finally {
    await client.end()
  }
}

main().catch(e => { console.error(e); process.exit(1) })
