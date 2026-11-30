#!/usr/bin/env node
/**
 * mini-supabase — servidor LOCAL de desenvolvimento que imita o suficiente
 * do Supabase (GoTrue + PostgREST) para rodar o app contra o Postgres local
 * do harness (scripts/db-local/check-migrations.sh).
 *
 *   node scripts/db-local/mini-supabase.mjs            # :54321, banco mh_check
 *   NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 \
 *   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local npx next dev
 *
 * Auth: qualquer email/senha entra como o gerente demo de hc-demo-01
 * (auth.uid = 07e6b10e-…). REST: cada requisição roda numa transação com
 * SET LOCAL ROLE authenticated + request.jwt.claims, então RLS e RPCs
 * SECURITY DEFINER se comportam como em produção.
 *
 * Cobertura do dialeto PostgREST: select (colunas, alias, embed por FK
 * 1-1/1-N com hints), filtros eq/neq/gt/gte/lt/lte/like/ilike/is/in/cs/cd/
 * not.*, or=(), order, limit/offset/Range, Prefer count=exact/return=
 * representation/resolution=merge-duplicates, on_conflict, object+json.
 * Realtime, storage e edge functions não são simulados.
 *
 * NUNCA exponha este servidor: ele conecta como superusuário local.
 */
import http from 'node:http'
import pg from 'pg'

// Tipos como o PostgREST devolve: date/timestamp como string (sem
// conversão para Date/UTC, que desloca o dia), numeric/int8 como número.
pg.types.setTypeParser(1082, (v) => v)
pg.types.setTypeParser(1114, (v) => v.replace(' ', 'T'))
pg.types.setTypeParser(1184, (v) => v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'))
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)))
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)))

const PORT = Number(process.env.MINI_SUPABASE_PORT || 54321)
const pool = new pg.Pool({
  host: process.env.PGHOST || '/home/postgres/mhdb',
  port: Number(process.env.PGPORT || 54329),
  user: process.env.PGUSER || 'postgres',
  database: process.env.MH_CHECK_DB || 'mh_check',
  max: 8,
})

const USER = {
  id: '07e6b10e-b0a3-49e9-b570-107a0aa93ba1',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'lucas@hotelcoach.dev',
  email_confirmed_at: new Date().toISOString(),
  phone: '',
  app_metadata: { provider: 'email', providers: ['email'], admin_access: true },
  user_metadata: { name: 'Lucas', role: 'manager' },
  identities: [],
  factors: [],
  created_at: '2026-04-01T12:00:00Z',
  updated_at: new Date().toISOString(),
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
function token() {
  const now = Math.floor(Date.now() / 1000)
  const claims = {
    sub: USER.id, aud: 'authenticated', role: 'authenticated', email: USER.email,
    aal: 'aal1', amr: [{ method: 'password', timestamp: now }], session_id: 'local',
    iat: now, exp: now + 3600, app_metadata: USER.app_metadata, user_metadata: USER.user_metadata,
  }
  return { jwt: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.local`, claims }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS',
  'Access-Control-Allow-Headers':
    'authorization,apikey,content-type,prefer,range,range-unit,x-client-info,accept-profile,content-profile,x-supabase-api-version,accept',
  'Access-Control-Expose-Headers': 'content-range,x-total-count',
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...CORS, ...headers })
  res.end(body === undefined ? '' : JSON.stringify(body))
}

const IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/
const q = (id) => {
  if (!IDENT.test(id)) throw Object.assign(new Error(`identificador inválido: ${id}`), { code: 'PGRST100' })
  return `"${id}"`
}

// ─── Catálogo (cache) ───────────────────────────────────────────────────
let fkCache = null
async function fks() {
  if (fkCache) return fkCache
  const { rows } = await pool.query(`
    SELECT c.conname, src.relname AS src, tgt.relname AS tgt,
           (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(c.conkey) WITH ORDINALITY k(n, ord)
              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n) AS src_cols,
           (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(c.confkey) WITH ORDINALITY k(n, ord)
              JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n) AS tgt_cols
      FROM pg_constraint c
      JOIN pg_class src ON src.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = src.relnamespace AND ns.nspname = 'public'
      JOIN pg_class tgt ON tgt.oid = c.confrelid
     WHERE c.contype = 'f'`)
  fkCache = rows
  return rows
}
const fnCache = new Map()
async function fnInfo(name) {
  if (fnCache.has(name)) return fnCache.get(name)
  const { rows } = await pool.query(
    `SELECT p.proretset, t.typname AS rettype, t.typtype,
            coalesce(p.proargnames, '{}') AS argnames,
            coalesce(p.proargmodes::text[], '{}') AS argmodes,
            (SELECT array_agg(format_type(x, NULL) ORDER BY o) FROM unnest(p.proargtypes) WITH ORDINALITY u(x, o)) AS argtypes
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
       JOIN pg_type t ON t.oid = p.prorettype
      WHERE p.proname = $1 ORDER BY p.pronargs DESC`, [name])
  fnCache.set(name, rows)
  return rows
}

// ─── Parser do select ───────────────────────────────────────────────────
function splitTop(s) {
  const out = []; let depth = 0; let cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur); cur = '' } else cur += ch
  }
  if (cur.trim()) out.push(cur)
  return out.map((x) => x.trim()).filter(Boolean)
}
function parseSelect(s) {
  return splitTop(s || '*').map((item) => {
    const m = item.match(/^(?:([a-zA-Z_][\w]*):)?([a-zA-Z_][\w]*)(?:!([\w]+))?(?:!inner|!left)?\((.*)\)$/s)
    if (m) return { embed: true, alias: m[1] || m[2], rel: m[2], hint: m[3], children: parseSelect(m[4]) }
    const c = item.match(/^(?:([a-zA-Z_][\w]*):)?([a-zA-Z_][\w]*|\*)(?:::\w+)?$/)
    if (c) return { col: c[2], alias: c[1] || c[2] }
    return { col: '*', alias: '*' }
  })
}
async function selectSql(table, alias, items) {
  const parts = []
  for (const it of items) {
    if (it.embed) {
      const all = await fks()
      const target = it.rel
      const singular = target.replace(/s$/, '')
      const byHint = (f) => !it.hint || f.conname === it.hint || f.src_cols[0] === it.hint || f.tgt_cols[0] === it.hint
      const toOne = all.filter((f) => f.src === table && (f.tgt === target || f.src_cols[0] === target || f.src_cols[0] === `${target}_id`) && byHint(f))
      const toMany = all.filter((f) => f.tgt === table && f.src === target && byHint(f))
      // Sem hint e com relações nos dois sentidos: 1-1 só se a coluna seguir <tabela>_id
      const conventional = toOne.find((f) => [`${singular}_id`, `${target}_id`, target].includes(f.src_cols[0]))
      let fk = null
      let many = false
      let tgtTable = target
      if (it.hint) { fk = toOne[0] || toMany[0]; many = !toOne[0] && !!toMany[0] }
      else if (conventional) fk = conventional
      else if (toMany[0]) { fk = toMany[0]; many = true }
      else fk = toOne[0] || null
      if (fk && !many) tgtTable = fk.tgt
      if (!fk) { parts.push(`NULL AS ${q(it.alias)}`); continue }
      const sub = `e_${parts.length}_${alias}`
      const inner = await selectSql(tgtTable, sub, it.children)
      const join = many
        ? fk.src_cols.map((c, i) => `${sub}.${q(c)} = ${alias}.${q(fk.tgt_cols[i])}`).join(' AND ')
        : fk.src_cols.map((c, i) => `${sub}.${q(fk.tgt_cols[i])} = ${alias}.${q(c)}`).join(' AND ')
      parts.push(many
        ? `coalesce((SELECT jsonb_agg(${inner.obj}) FROM ${q(tgtTable)} ${sub} WHERE ${join}), '[]'::jsonb) AS ${q(it.alias)}`
        : `(SELECT ${inner.obj} FROM ${q(tgtTable)} ${sub} WHERE ${join} LIMIT 1) AS ${q(it.alias)}`)
    } else if (it.col === '*') {
      parts.push(`${alias}.*`)
    } else {
      parts.push(`${alias}.${q(it.col)} AS ${q(it.alias)}`)
    }
  }
  // objeto json para embeds aninhados
  const objParts = []
  for (const it of items) {
    if (it.col === '*') objParts.push(`to_jsonb(${alias})`)
  }
  const named = parts.filter((p) => !p.endsWith(`${alias}.*`)).map((p) => {
    const m = p.match(/ AS "([^"]+)"$/)
    return m ? `jsonb_build_object('${m[1]}', ${p.slice(0, p.lastIndexOf(' AS '))})` : null
  }).filter(Boolean)
  const obj = [...objParts, ...named].join(' || ') || `to_jsonb(${alias})`
  return { cols: parts.join(', ') || `${alias}.*`, obj }
}

// ─── Filtros ────────────────────────────────────────────────────────────
const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'LIKE', ilike: 'ILIKE' }
function parseList(v) {
  return v.replace(/^\(|\)$/g, '').split(',').map((x) => x.trim().replace(/^"|"$/g, ''))
}
function filterSql(alias, col, expr, params) {
  let negate = false
  let e = expr
  if (e.startsWith('not.')) { negate = true; e = e.slice(4) }
  const dot = e.indexOf('.')
  const op = e.slice(0, dot)
  const raw = e.slice(dot + 1)
  const colSql = col.includes('->') ? `${alias}.${col.replace(/^(\w+)/, (m) => q(m))}` : `${alias}.${q(col)}`
  let sql
  if (OPS[op]) {
    params.push(op === 'like' || op === 'ilike' ? raw.replace(/\*/g, '%') : raw)
    sql = `${colSql}::text ${OPS[op]} $${params.length}`
    if (['gt', 'gte', 'lt', 'lte'].includes(op)) sql = `${colSql} ${OPS[op]} $${params.length}`
    if (op === 'eq' || op === 'neq') sql = `${colSql}::text ${OPS[op]} $${params.length}::text`
  } else if (op === 'is') {
    sql = `${colSql} IS ${raw.toLowerCase() === 'null' ? 'NULL' : raw.toLowerCase() === 'true' ? 'TRUE' : raw.toLowerCase() === 'false' ? 'FALSE' : 'UNKNOWN'}`
  } else if (op === 'in') {
    params.push(parseList(raw))
    sql = `${colSql}::text = ANY($${params.length}::text[])`
  } else if (op === 'cs' || op === 'cd') {
    params.push(raw.startsWith('{') ? raw : raw)
    sql = `${colSql} ${op === 'cs' ? '@>' : '<@'} $${params.length}`
  } else {
    throw Object.assign(new Error(`operador não suportado: ${op}`), { code: 'PGRST100' })
  }
  return negate ? `NOT (${sql})` : sql
}
function orSql(alias, value, params) {
  const items = splitTop(value.replace(/^\(|\)$/g, ''))
  return '(' + items.map((it) => {
    if (it.startsWith('and(')) return '(' + splitTop(it.slice(4, -1)).map((x) => conditionFromDotted(alias, x, params)).join(' AND ') + ')'
    return conditionFromDotted(alias, it, params)
  }).join(' OR ') + ')'
}
function conditionFromDotted(alias, it, params) {
  const i = it.indexOf('.')
  return filterSql(alias, it.slice(0, i), it.slice(i + 1), params)
}
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'or', 'and', 'on_conflict', 'columns'])

function buildWhere(alias, sp, params) {
  const conds = []
  for (const [k, v] of sp.entries()) {
    if (RESERVED.has(k)) {
      if (k === 'or') conds.push(orSql(alias, v, params))
      continue
    }
    if (k.includes('.')) continue // filtros em embeds: ignorados
    conds.push(filterSql(alias, k, v, params))
  }
  return conds.length ? `WHERE ${conds.join(' AND ')}` : ''
}
function buildOrder(alias, order) {
  if (!order) return ''
  return 'ORDER BY ' + order.split(',').map((o) => {
    const [c, dir, nulls] = o.split('.')
    if (c.includes('(')) return null
    return `${alias}.${q(c)} ${dir === 'desc' ? 'DESC' : 'ASC'}${nulls === 'nullsfirst' ? ' NULLS FIRST' : nulls === 'nullslast' ? ' NULLS LAST' : ''}`
  }).filter(Boolean).join(', ')
}

// ─── Execução com contexto de auth ──────────────────────────────────────
async function withAuth(authHeader, fn) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const authed = authHeader && authHeader.split(' ')[1] && authHeader.split(' ')[1].split('.').length === 3 && !authHeader.includes('local-anon')
    let claims = { role: 'anon' }
    // Chave de serviço (SUPABASE_SECRET_KEY do app, padrão 'local-service') → service_role.
    const bearer = authHeader ? authHeader.split(' ')[1] : ''
    if (bearer && bearer === (process.env.MINI_SERVICE_KEY || 'local-service')) claims = { role: 'service_role' }
    else if (authed) {
      try { claims = JSON.parse(Buffer.from(authHeader.split(' ')[1].split('.')[1], 'base64url').toString()) } catch { /* anon */ }
    }
    await client.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', $3, true)`,
      [JSON.stringify(claims), claims.sub || '', claims.role || 'anon'])
    const pgRole = claims.role === 'authenticated' || claims.role === 'service_role' ? claims.role : 'anon'
    await client.query(`SET LOCAL ROLE ${pgRole}`)
    const out = await fn(client)
    await client.query('COMMIT')
    return out
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    client.release()
  }
}

function pgErr(res, e) {
  const status = e.code === '42501' ? 403 : e.code === 'PGRST116' ? 406 : e.code === '23505' ? 409 : 400
  send(res, status, { code: e.code || 'PGRST000', message: e.message, details: e.detail || null, hint: e.hint || null })
}

async function readBody(req) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const raw = Buffer.concat(chunks).toString()
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return raw }
}

// ─── Handlers ───────────────────────────────────────────────────────────
async function handleRpc(req, res, name, sp) {
  const body = req.method === 'GET' ? Object.fromEntries(sp.entries()) : (await readBody(req)) || {}
  const infos = await fnInfo(name)
  if (!infos.length) return send(res, 404, { code: 'PGRST202', message: `função ${name} não encontrada` })
  const keys = Object.keys(body)
  const info = infos.find((i) => keys.every((k) => i.argnames.includes(k))) || infos[0]
  const params = []
  const args = keys.map((k) => {
    const idx = info.argnames.indexOf(k)
    const type = info.argtypes?.[idx] || 'text'
    const v = body[k]
    params.push(v !== null && typeof v === 'object' && !type.endsWith('[]') ? JSON.stringify(v) : v)
    return `${q(k)} => $${params.length}::${type}`
  })
  const call = `public.${q(name)}(${args.join(', ')})`
  const returnsRows = info.proretset || info.typtype === 'c' || info.rettype === 'record'
  const single = (req.headers.accept || '').includes('vnd.pgrst.object')
  const data = await withAuth(req.headers.authorization, async (c) => {
    if (returnsRows) return (await c.query(`SELECT * FROM ${call}`, params)).rows
    return (await c.query(`SELECT ${call} AS r`, params)).rows[0]?.r ?? null
  })
  if (single && Array.isArray(data)) return send(res, 200, data[0] ?? null)
  send(res, 200, data)
}

async function handleTable(req, res, table, sp) {
  const prefer = req.headers.prefer || ''
  const single = (req.headers.accept || '').includes('vnd.pgrst.object')
  const items = parseSelect(sp.get('select') || '*')
  const alias = 't0'

  if (req.method === 'GET' || req.method === 'HEAD') {
    const params = []
    const where = buildWhere(alias, sp, params)
    const sel = await selectSql(table, alias, items)
    let limit = sp.get('limit')
    let offset = sp.get('offset')
    const range = req.headers.range
    if (range && /^\d+-\d+$/.test(range)) {
      const [a, b] = range.split('-').map(Number)
      offset = String(a); limit = String(b - a + 1)
    }
    const sql = `SELECT ${sel.cols} FROM public.${q(table)} ${alias} ${where} ${buildOrder(alias, sp.get('order'))}` +
      `${limit ? ` LIMIT ${Number(limit)}` : ''}${offset ? ` OFFSET ${Number(offset)}` : ''}`
    const wantCount = /count=(exact|planned|estimated)/.test(prefer)
    const { rows, total } = await withAuth(req.headers.authorization, async (c) => {
      const r = req.method === 'HEAD' ? { rows: [] } : await c.query(sql, params)
      const t = wantCount ? Number((await c.query(`SELECT count(*) FROM public.${q(table)} ${alias} ${where}`, params)).rows[0].count) : null
      return { rows: r.rows, total: t }
    })
    const headers = {}
    if (wantCount) headers['Content-Range'] = `${offset || 0}-${Math.max(0, (Number(offset) || 0) + rows.length - 1)}/${total}`
    if (req.method === 'HEAD') return send(res, 200, undefined, headers)
    if (single) {
      if (rows.length !== 1) return send(res, 406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `${rows.length} rows` })
      return send(res, 200, rows[0], headers)
    }
    return send(res, 200, rows, headers)
  }

  const body = await readBody(req)
  const returning = prefer.includes('return=representation') ? 'RETURNING *' : ''
  if (req.method === 'POST') {
    const rows = Array.isArray(body) ? body : [body]
    if (!rows.length) return send(res, 201, [])
    const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r))))
    const params = []
    const values = rows.map((r) => '(' + cols.map((c) => {
      if (!(c in r)) return 'DEFAULT'
      const v = r[c]
      params.push(v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v)
      return `$${params.length}`
    }).join(', ') + ')').join(', ')
    let conflict = ''
    if (prefer.includes('resolution=')) {
      const target = sp.get('on_conflict') || 'id'
      conflict = prefer.includes('ignore-duplicates')
        ? `ON CONFLICT (${target.split(',').map(q).join(', ')}) DO NOTHING`
        : `ON CONFLICT (${target.split(',').map(q).join(', ')}) DO UPDATE SET ${cols.map((c) => `${q(c)} = EXCLUDED.${q(c)}`).join(', ')}`
    }
    const out = await withAuth(req.headers.authorization, (c) =>
      c.query(`INSERT INTO public.${q(table)} (${cols.map(q).join(', ')}) VALUES ${values} ${conflict} ${returning}`, params))
    if (!returning) return send(res, 201, undefined)
    return send(res, 201, single ? out.rows[0] ?? null : out.rows)
  }
  if (req.method === 'PATCH') {
    const params = []
    const sets = Object.entries(body || {}).map(([c, v]) => {
      params.push(v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v)
      return `${q(c)} = $${params.length}`
    })
    const where = buildWhere(alias, sp, params)
    const out = await withAuth(req.headers.authorization, (c) =>
      c.query(`UPDATE public.${q(table)} ${alias} SET ${sets.join(', ')} ${where} ${returning}`, params))
    if (!returning) return send(res, 204, undefined)
    return send(res, 200, single ? out.rows[0] ?? null : out.rows)
  }
  if (req.method === 'DELETE') {
    const params = []
    const where = buildWhere(alias, sp, params)
    const out = await withAuth(req.headers.authorization, (c) => c.query(`DELETE FROM public.${q(table)} ${alias} ${where} ${returning}`, params))
    if (!returning) return send(res, 204, undefined)
    return send(res, 200, out.rows)
  }
  send(res, 405, { message: 'método não suportado' })
}

async function handleAuth(req, res, path) {
  if (path.startsWith('/auth/v1/token') || path.startsWith('/auth/v1/signup') || path.startsWith('/auth/v1/verify')) {
    await readBody(req)
    const { jwt, claims } = token()
    return send(res, 200, {
      access_token: jwt, token_type: 'bearer', expires_in: 3600, expires_at: claims.exp,
      refresh_token: 'local-refresh', user: USER,
    })
  }
  if (path.startsWith('/auth/v1/user')) return send(res, 200, USER)
  if (path.startsWith('/auth/v1/logout')) return send(res, 204, undefined)
  if (path.startsWith('/auth/v1/factors')) return send(res, 200, { all: [], totp: [], phone: [] })
  if (path.startsWith('/auth/v1/settings')) return send(res, 200, { external: { email: true }, disable_signup: true, mailer_autoconfirm: true })
  return send(res, 200, {})
}

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, undefined)
  const url = new URL(req.url, `http://localhost:${PORT}`)
  const path = url.pathname
  try {
    if (path.startsWith('/auth/v1')) return await handleAuth(req, res, path)
    if (path.startsWith('/rest/v1/rpc/')) return await handleRpc(req, res, decodeURIComponent(path.slice('/rest/v1/rpc/'.length)), url.searchParams)
    if (path.startsWith('/rest/v1/')) return await handleTable(req, res, decodeURIComponent(path.slice('/rest/v1/'.length)), url.searchParams)
    if (path.startsWith('/storage/v1') || path.startsWith('/functions/v1')) return send(res, 200, { ok: false, local: true, message: 'não simulado no mini-supabase' })
    return send(res, 404, { message: 'not found' })
  } catch (e) {
    if (process.env.MINI_SUPABASE_DEBUG) console.error(path, e.message)
    return pgErr(res, e)
  }
}).listen(PORT, () => console.log(`mini-supabase em http://localhost:${PORT} → ${pool.options.database}`))
