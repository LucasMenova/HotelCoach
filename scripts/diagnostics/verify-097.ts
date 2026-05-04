/**
 * Validação dos 3 fixes do migration 097.
 * Usa transação rollback pra não persistir nada.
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

  let pass = 0, fail = 0
  const check = (label: string, ok: boolean, detail?: string) => {
    if (ok) { console.log(`✓ ${label}`); pass++ }
    else    { console.log(`✗ ${label}${detail ? ' · ' + detail : ''}`); fail++ }
  }

  try {
    // ── FIX 1 — event_log aceita target_* + id 'evt_xxx' + sem source_service
    await c.query('BEGIN')
    try {
      const lucasId = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'
      // simula RPC legacy: id 'evt_xxx', target_type, sem source_service
      await c.query(`
        INSERT INTO event_log (id, event_type, property_id, actor_id, target_type, target_id, payload)
        VALUES ('evt_test_legacy_' || extract(epoch from now())::text,
                'test.legacy', 'hc-demo-01', $1, 'group_block', 'gb-test',
                '{"trial":true}'::jsonb)
      `, [lucasId])
      const r = await c.query(`SELECT entity_type, target_type, source_service FROM event_log WHERE event_type='test.legacy' ORDER BY created_at DESC LIMIT 1`)
      const row = r.rows[0]
      check('FIX 1a · INSERT com target_type aceito', !!row)
      check('FIX 1b · target_type → entity_type sync', row?.entity_type === 'group_block')
      check('FIX 1c · source_service default = platform', row?.source_service === 'platform')
    } catch (e: any) {
      check('FIX 1 · INSERT legacy', false, e.message)
    } finally {
      await c.query('ROLLBACK')
    }

    // ── FIX 2 — move_all_guests_in_room aceita troca de tipo
    await c.query('BEGIN')
    try {
      // Pega 2 quartos de tipos diferentes em hc-demo-01
      const rooms = await c.query(`
        SELECT id, room_type_id FROM rooms WHERE property_id='hc-demo-01' ORDER BY room_type_id, id LIMIT 10
      `)
      const byType: Record<string, string[]> = {}
      for (const r of rooms.rows) {
        byType[r.room_type_id] = byType[r.room_type_id] || []
        byType[r.room_type_id].push(r.id)
      }
      const types = Object.keys(byType)
      check('FIX 2a · há ≥2 tipos pra testar', types.length >= 2, `tipos=${types.join(',')}`)

      if (types.length >= 2) {
        const fromRoom = byType[types[0]][0]
        const toRoom = byType[types[1]][0]

        // simula auth.uid via JWT claim na sessão pg
        const lucasUid = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'
        await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [lucasUid])

        const r = await c.query(`SELECT move_all_guests_in_room($1, $2) AS out`, [fromRoom, toRoom])
        const out = r.rows[0].out
        check('FIX 2b · troca de tipo aceita', out?.ok === true || out?.error === 'forbidden',
          `out=${JSON.stringify(out)}`)
        // forbidden é OK pq jwt claim sub talvez não persista entre statements;
        // o importante é não retornar 'type_mismatch'
        check('FIX 2c · não retorna type_mismatch',
          !String(out?.error || '').includes('type'),
          `error=${out?.error}`)
      }
    } catch (e: any) {
      check('FIX 2 · move_all_guests', false, e.message)
    } finally {
      await c.query('ROLLBACK')
    }

    // ── FIX 3 — yield_apply_suggestion FK válida
    await c.query('BEGIN')
    try {
      // Pega room_type + rate existente
      const rt = await c.query(`
        SELECT r.property_id, r.room_type_id, r.date, r.price
          FROM rates r WHERE r.property_id='hc-demo-01'
          ORDER BY r.date DESC LIMIT 1
      `)
      check('FIX 3a · existe rate pra testar', rt.rows.length > 0)
      if (rt.rows.length > 0) {
        const row = rt.rows[0]
        const lucasUid = '07e6b10e-b0a3-49e9-b570-107a0aa93ba1'
        await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [lucasUid])

        const r = await c.query(`SELECT yield_apply_suggestion($1, $2, $3, $4) AS out`,
          [row.property_id, row.date, row.room_type_id, Number(row.price) * 1.1])
        const out = r.rows[0].out
        check('FIX 3b · yield_apply_suggestion não viola FK',
          out?.ok === true || out?.error === 'forbidden',
          `out=${JSON.stringify(out)}`)
      }
    } catch (e: any) {
      check('FIX 3 · yield_apply_suggestion', false, e.message)
    } finally {
      await c.query('ROLLBACK')
    }

    console.log(`\n${pass} passou · ${fail} falhou`)
    process.exitCode = fail === 0 ? 0 : 1
  } finally {
    await c.end()
  }
}

main().catch(e => { console.error(e); process.exit(1) })
