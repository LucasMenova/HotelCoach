/**
 * Simula chamada do yield_horizon como usuário Lucas pra ver o erro real.
 * Usa SET LOCAL ROLE authenticated + request.jwt.claim.sub.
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
    // 1. Pega o user_id do Lucas
    const u = await client.query<{ id: string; auth_user_id: string }>(
      `SELECT p.id, pm.auth_user_id::text AS auth_user_id
       FROM profiles p
       JOIN property_memberships pm ON pm.auth_user_id = p.auth_user_id
       WHERE p.email = 'lucas@hotelcoach.dev'
       LIMIT 1`
    )
    if (u.rows.length === 0) {
      console.log('Lucas não encontrado em profiles. Tentando email alternativo…')
      const all = await client.query(`SELECT id, name, email, auth_user_id FROM profiles WHERE email LIKE '%lucas%' OR email LIKE '%hotelcoach%' LIMIT 5`)
      console.log('Profiles encontrados:', all.rows)
      return
    }
    const authUid = u.rows[0].auth_user_id
    console.log(`→ Lucas auth_user_id = ${authUid}`)

    // 2. Pega property
    const props = await client.query<{ id: string; name: string }>(
      `SELECT properties.id, properties.name
       FROM properties
       JOIN property_memberships pm ON pm.property_id = properties.id
       WHERE pm.auth_user_id = $1`,
      [authUid]
    )
    console.log(`→ Properties acessíveis:`, props.rows)
    if (props.rows.length === 0) return
    const propertyId = props.rows[0].id

    // 3. Setup session pra simular auth.uid()
    await client.query('BEGIN')
    await client.query(`SET LOCAL ROLE authenticated`)
    await client.query(`SET LOCAL "request.jwt.claim.sub" = '${authUid}'`)

    // 4. Chama yield_horizon
    try {
      const r = await client.query(`SELECT yield_horizon($1::text, 30) AS r`, [propertyId])
      const result = r.rows[0]?.r
      console.log(`\n✓ yield_horizon (autenticado):`, JSON.stringify(result).slice(0, 400))
    } catch (e: unknown) {
      const err = e as { message?: string; code?: string; detail?: string }
      console.log(`\n✗ yield_horizon ERROR:`, err.message)
      console.log(`  code:`, err.code)
      console.log(`  detail:`, err.detail)
    }

    try {
      const r = await client.query(`SELECT yield_kpi_summary($1::text, 30) AS r`, [propertyId])
      console.log(`\n✓ yield_kpi_summary:`, JSON.stringify(r.rows[0]?.r))
    } catch (e: unknown) {
      const err = e as { message?: string; code?: string }
      console.log(`\n✗ yield_kpi_summary ERROR:`, err.message)
    }

    await client.query('ROLLBACK')
  } catch (e) {
    console.error('Erro:', e)
  } finally {
    await client.end()
  }
}

main().catch(e => { console.error(e); process.exit(1) })
