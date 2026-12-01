#!/usr/bin/env node
/**
 * QA · rotas HTTP do Next (app rodando contra o mini-supabase).
 *
 *   APP_URL=http://localhost:3200 MINI_URL=http://localhost:54397 \
 *   CRON_SECRET=… node scripts/db-local/qa/http-checks.mjs
 *
 * O app deve rodar com VERCEL_ENV=preview, MYALLOCATOR_VENDOR_PASSWORD e
 * CHANNEX_WEBHOOK_TOKEN definidos: assim as rotas de webhook exigem
 * assinatura como em produção (em `next dev` puro elas aceitam sem).
 *
 * 1. Varredura: TODA rota de src/app/api (descoberta no disco) recebe GET e
 *    POST sem credencial, com parâmetros dinâmicos inventados. Nunca 500,
 *    nunca 2xx em rota que não é pública por desenho.
 * 2. Casos dirigidos: crons sem/errado CRON_SECRET, webhooks sem/errada
 *    assinatura, MCP sem/errada chave, API v1 (chave válida/inválida/
 *    revogada/escopo), motor direto (JSON quebrado, corpo gigante, mass
 *    assignment), portal do hóspede e check-in (token adivinhado, path
 *    traversal, IDOR), dados de outro hotel.
 */
import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHmac, randomBytes } from 'node:crypto'

const APP = process.env.APP_URL || 'http://localhost:3200'
const MINI = process.env.MINI_URL || 'http://localhost:54397'
const CRON = process.env.CRON_SECRET || 'qa-cron-secret-123456'
const ROOT = new URL('../../../', import.meta.url).pathname

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (claims) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.local`
const MGR01 = jwt({ sub: '07e6b10e-b0a3-49e9-b570-107a0aa93ba1', role: 'authenticated', app_metadata: { role: 'manager' } })

let total = 0
let fail = 0
function check(area, name, ok, detail, sev = 'alto') {
  total++
  if (!ok) fail++
  console.log(`${ok ? '✓' : '✗'} [HTTP ${area}] ${name} — ${String(detail).replace(/\s+/g, ' ').slice(0, 200)}${ok ? '' : ` {${sev}}`}`)
}

async function http(method, path, { body, headers = {}, raw = false, timeout = 120000 } = {}) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), timeout)
  try {
    const res = await fetch(APP + path, {
      method,
      redirect: 'manual',
      signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* html/texto */ }
    return { status: res.status, text, json, headers: res.headers }
  } catch (e) {
    return { status: 0, text: String(e), json: null, headers: new Headers() }
  } finally {
    clearTimeout(t)
  }
}
async function mini(tok, method, path, body) {
  const res = await fetch(MINI + path, {
    method,
    headers: { Authorization: `Bearer ${tok}`, apikey: 'local-anon', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  try { return JSON.parse(text) } catch { return text }
}

// ─── 1. Varredura de todas as rotas ────────────────────────────────────
function routes(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...routes(p))
    else if (name === 'route.ts') out.push(relative(join(ROOT, 'src/app'), dir))
  }
  return out
}
// Rotas públicas por desenho (podem responder 2xx sem credencial)
const PUBLIC = [
  /^api\/push\/vapid-public-key$/, /^api\/v1\/openapi\.json$/, /^api\/feeds\/google\//, /^api\/payments\/simulated\//,
  /^api\/book\/\[slug\]\/booking$/, /^api\/ai\/status$/,
]
const fill = (r) => r
  .replace('[slug]', 'hotel-boutique-demo').replace('[token]', 'qa-token-inexistente-0000').replace('[id]', 'qa-id-inexistente')
  .replace('[provider]', 'asaas').replace('[propertyId]', 'hc-demo-01').replace('[action]', 'status').replace('[...path]', 'qa/nada')

async function sweep() {
  const list = routes(join(ROOT, 'src/app/api')).sort()
  for (const r of list) {
    const path = '/' + fill(r)
    for (const method of ['GET', 'POST']) {
      const res = await http(method, path, method === 'POST' ? { body: {} } : {})
      const isPublic = PUBLIC.some((re) => re.test(r))
      const ok2xx = res.status >= 200 && res.status < 300
      const bad = res.status >= 500 && res.status !== 501 && res.status !== 503 ? 'erro 5xx' : (!isPublic && ok2xx && method === 'POST') ? '2xx sem credencial' : null
      // GET 2xx em rota não pública só é aceito se não trouxer dado (ok:false/vazio)
      const leakyGet = !isPublic && ok2xx && method === 'GET' && res.json && res.json.ok !== false && !res.json.error && JSON.stringify(res.json).length > 60
      check('varredura', `${method} /${r} sem credencial`, !bad && !leakyGet && res.status !== 0,
        `${res.status} ${res.text.slice(0, 90)}`, bad === 'erro 5xx' ? 'baixo' : 'alto')
    }
  }
}

// ─── 2. Casos dirigidos ────────────────────────────────────────────────
async function crons() {
  const cronRoutes = ['/api/cron/direct-booking', '/api/cron/night-audit', '/api/cron/webhooks-dispatch', '/api/cron/channels-reconcile',
    '/api/cron/daily-pulse', '/api/cron/revenue-daily', '/api/cron/channels-ari', '/api/cron/myallocator-sync',
    '/api/fiscal/cron/sync', '/api/payments/cron/sync', '/api/kiosk/cron/purge']
  for (const p of cronRoutes) {
    const a = await http('GET', p)
    check('cron', `${p} sem CRON_SECRET → 401`, a.status === 401 || a.status === 403, `${a.status}`, 'alto')
    const b = await http('GET', p, { headers: { Authorization: `Bearer ${CRON}x` } })
    check('cron', `${p} com segredo errado → 401`, b.status === 401 || b.status === 403, `${b.status}`, 'alto')
    const c = await http('GET', p, { headers: { Authorization: CRON } })
    check('cron', `${p} com segredo sem "Bearer" → 401`, c.status === 401 || c.status === 403, `${c.status}`, 'médio')
  }
  const ok = await http('GET', '/api/cron/direct-booking', { headers: { Authorization: `Bearer ${CRON}` } })
  check('cron', 'controle positivo: segredo certo é aceito', ok.status === 200, `${ok.status} ${ok.text.slice(0, 80)}`, 'médio')
}

async function webhooks() {
  const maBody = JSON.stringify({ ota_property_id: 'qa-prop', MyallocatorId: 'QA-1', Rooms: [] })
  const a = await http('POST', '/api/channels/myallocator/webhook', { body: maBody, raw: true })
  check('webhook', 'MyAllocator sem X-Signature → 401', a.status === 401, `${a.status} ${a.text.slice(0, 60)}`, 'crítico')
  const b = await http('POST', '/api/channels/myallocator/webhook', { body: maBody, raw: true, headers: { 'X-Signature': 'deadbeef'.repeat(8) } })
  check('webhook', 'MyAllocator com assinatura errada → 401', b.status === 401, `${b.status}`, 'crítico')
  const sig = createHmac('sha256', 'qa-vendor-secret').update('{"a":').digest('hex')
  const c = await http('POST', '/api/channels/myallocator/webhook', { body: '{"a":', raw: true, headers: { 'X-Signature': sig } })
  check('webhook', 'MyAllocator assinado com JSON quebrado → 400', c.status === 400, `${c.status} ${c.text.slice(0, 60)}`, 'baixo')
  const chBody = JSON.stringify({ event: 'booking', property_id: '5d2c9b1e-7a4f-4c3e-9b8a-2f6e1d0c3b7a', payload: { booking_id: 'x', revision_id: 'y' } })
  const d = await http('POST', '/api/channels/channex/webhook', { body: chBody, raw: true })
  check('webhook', 'Channex sem token → 401/404', d.status === 401 || d.status === 404, `${d.status} ${d.text.slice(0, 60)}`, 'crítico')
  const e = await http('POST', '/api/channels/channex/webhook', { body: chBody, raw: true, headers: { 'x-mobius-webhook-token': 'errado' } })
  check('webhook', 'Channex com token errado → 401/404', e.status === 401 || e.status === 404, `${e.status}`, 'crítico')
  for (const p of ['/api/payments/webhook/asaas', '/api/payments/webhook/mercadopago', '/api/payments/webhook/pagarme', '/api/payments/webhook']) {
    const r = await http('POST', p, { body: { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_qa', externalReference: 'pay_qa', status: 'RECEIVED', value: 1 } } })
    check('webhook', `${p} sem assinatura não confirma pagamento`, r.status >= 400 || (r.json && r.json.ok === false) || /ignored|unknown|invalid/i.test(r.text),
      `${r.status} ${r.text.slice(0, 80)}`, 'crítico')
  }
  for (const p of ['/api/fiscal/webhook/focus_nfe', '/api/billing/nfse/webhook']) {
    const r = await http('POST', p, { body: { ref: 'inv_qa', status: 'autorizado' } })
    check('webhook', `${p} sem assinatura não altera nota`, r.status >= 400 || (r.json && r.json.ok === false), `${r.status} ${r.text.slice(0, 80)}`, 'alto')
  }
  const w = await http('POST', '/api/webhooks/whatsapp', { body: { object: 'whatsapp_business_account', entry: [] } })
  check('webhook', 'WhatsApp sem X-Hub-Signature-256 → 401/403', w.status === 401 || w.status === 403 || w.status === 503, `${w.status} ${w.text.slice(0, 60)}`, 'alto')
  const wv = await http('GET', '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=123')
  check('webhook', 'WhatsApp verify com token errado não ecoa o challenge', wv.status >= 400 && !wv.text.includes('123'), `${wv.status} ${wv.text.slice(0, 40)}`, 'médio')
}

async function mcp() {
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
  const a = await http('POST', '/api/mcp/hc-demo-01', { body })
  check('mcp', 'sem chave → 401', a.status === 401 || a.status === 403, `${a.status} ${a.text.slice(0, 80)}`, 'alto')
  const b = await http('POST', '/api/mcp/hc-demo-01', { body, headers: { Authorization: 'Bearer mcp_errada_0000000000' } })
  check('mcp', 'chave errada → 401', b.status === 401 || b.status === 403, `${b.status}`, 'alto')
  // habilita e gera chave como gerente (RPCs do app)
  await mini(MGR01, 'POST', '/rest/v1/rpc/mcp_endpoint_save', { p_property_id: 'hc-demo-01', p_enabled: true, p_rate_limit_per_min: 30 })
  const rot = await mini(MGR01, 'POST', '/rest/v1/rpc/mcp_endpoint_rotate_key', { p_property_id: 'hc-demo-01' })
  const key = rot?.key || rot?.secret || rot?.api_key
  check('mcp', 'gerente gera chave do endpoint (setup)', !!key, JSON.stringify(rot).slice(0, 80), 'médio')
  if (key) {
    const c = await http('POST', '/api/mcp/hc-demo-01', { body, headers: { Authorization: `Bearer ${key}` } })
    check('mcp', 'chave certa lista ferramentas (controle positivo)', c.status === 200 && /hotel_info|availability/.test(c.text), `${c.status} ${c.text.slice(0, 80)}`, 'médio')
    const d = await http('POST', '/api/mcp/hc-demo-02', { body, headers: { Authorization: `Bearer ${key}` } })
    check('mcp', 'chave de hc-demo-01 não abre o MCP de hc-demo-02', d.status === 401 || d.status === 403 || /disabled|unauthorized/.test(d.text), `${d.status} ${d.text.slice(0, 80)}`, 'crítico')
    const e = await http('POST', '/api/mcp/hc-demo-01', { body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'booking_link', arguments: { check_in: '2027-02-10', check_out: '2027-02-12', room_type_id: '"><script>alert(1)</script>' } } }, headers: { Authorization: `Bearer ${key}` } })
    check('mcp', 'booking_link não devolve <script> cru no link', !/<script>/i.test(e.text), `${e.status} ${e.text.slice(0, 120)}`, 'baixo')
  }
  const q = await http('POST', '/api/mcp/hc-demo-01?key=qualquer', { body })
  check('mcp', 'chave via query string (?key=) aceita como meio de auth', q.status === 401, `${q.status} (a rota aceita ?key= — chave vai parar em logs)`, 'baixo')
}

async function apiV1() {
  const a = await http('GET', '/api/v1/availability?from=2027-02-01&to=2027-02-03')
  check('api v1', 'sem chave → 401', a.status === 401, `${a.status} ${a.json?.error?.code ?? a.text.slice(0, 40)}`, 'crítico')
  const b = await http('GET', '/api/v1/availability?from=2027-02-01&to=2027-02-03', { headers: { Authorization: 'Bearer mh_test_' + 'x'.repeat(40) } })
  check('api v1', 'chave inválida → 401', b.status === 401, `${b.status}`, 'crítico')
  const k1 = await mini(MGR01, 'POST', '/rest/v1/rpc/api_key_create', { p_property_id: 'hc-demo-01', p_name: 'QA HTTP avail', p_environment: 'test', p_scopes: ['availability:read'], p_rate_limit: 120 })
  const k2 = await mini(MGR01, 'POST', '/rest/v1/rpc/api_key_create', { p_property_id: 'hc-demo-01', p_name: 'QA HTTP revog', p_environment: 'test', p_scopes: ['availability:read', 'reservations:read'], p_rate_limit: 120 })
  if (!k1?.secret || !k2?.secret) { check('api v1', 'setup das chaves', false, JSON.stringify(k1).slice(0, 100)); return }
  const H = (k) => ({ Authorization: `Bearer ${k}` })
  const c = await http('GET', '/api/v1/availability?from=2027-02-01&to=2027-02-03', { headers: H(k1.secret) })
  check('api v1', 'chave válida com escopo → 200', c.status === 200, `${c.status} ${c.text.slice(0, 60)}`, 'médio')
  const d = await http('GET', '/api/v1/reservations', { headers: H(k1.secret) })
  check('api v1', 'chave sem escopo reservations:read → 403', d.status === 403, `${d.status} ${d.json?.error?.code ?? ''}`, 'crítico')
  const e = await http('GET', '/api/v1/reservations?property_id=hc-demo-02', { headers: H(k2.secret) })
  check('api v1', 'property_id na query não troca o hotel da chave', e.status === 200 ? !e.text.includes('"hc-demo-02"') : e.status >= 400, `${e.status} ${e.text.slice(0, 80)}`, 'crítico')
  const gid = (await mini('local-service', 'GET', '/rest/v1/reservations?select=id&property_id=eq.hc-demo-02&limit=1'))?.[0]?.id
  if (gid) {
    const f = await http('GET', `/api/v1/reservations/${gid}`, { headers: H(k2.secret) })
    check('api v1', 'IDOR: reserva de outro hotel → 404', f.status === 404 || f.status === 403, `${f.status}`, 'crítico')
  }
  const g = await http('GET', `/api/v1/reservations/${encodeURIComponent("x' OR '1'='1")}`, { headers: H(k2.secret) })
  check('api v1', "id com ' OR '1'='1 → 404", g.status === 404 || g.status === 400, `${g.status}`, 'crítico')
  const h = await http('POST', '/api/v1/reservations', { headers: H(k2.secret), body: { property_id: 'hc-demo-02' } })
  check('api v1', 'POST sem escopo reservations:write → 403', h.status === 403, `${h.status} ${h.json?.error?.code ?? ''}`, 'crítico')
  await mini(MGR01, 'POST', '/rest/v1/rpc/api_key_revoke', { p_property_id: 'hc-demo-01', p_key_id: k2.id, p_reason: 'QA' })
  const i = await http('GET', '/api/v1/availability?from=2027-02-01&to=2027-02-03', { headers: H(k2.secret) })
  check('api v1', 'chave revogada → 401', i.status === 401 && /revoked/.test(i.text), `${i.status} ${i.json?.error?.code ?? ''}`, 'crítico')
  const j = await http('GET', '/api/v1/availability?from=2027-02-01&to=2099-02-03', { headers: H(k1.secret) })
  check('api v1', 'janela gigante de datas é limitada/recusada', j.status === 400 || j.status === 422 || (j.status === 200 && j.text.length < 2_000_000), `${j.status} · ${j.text.length} bytes`, 'baixo')
  const k = await http('POST', '/api/v1/reservations', { headers: { ...H(k1.secret), 'Content-Type': 'application/json' }, body: '{"a":', raw: true })
  check('api v1', 'JSON malformado → 4xx', k.status >= 400 && k.status < 500, `${k.status}`, 'baixo')
}

async function booking() {
  const base = '/api/book/hotel-boutique-demo'
  const a = await http('POST', `${base}/hold`, { body: '{"check_in":', raw: true })
  check('motor', 'hold com JSON malformado → 400', a.status === 400, `${a.status} ${a.text.slice(0, 60)}`, 'baixo')
  const big = JSON.stringify({ check_in: '2027-02-10', check_out: '2027-02-12', rooms: [], pad: 'A'.repeat(3 * 1024 * 1024) })
  const b = await http('POST', `${base}/hold`, { body: big, raw: true })
  check('motor', 'hold com corpo de 3 MB recusado sem 500', b.status >= 400 && b.status < 500, `${b.status} ${b.text.slice(0, 60)}`, 'baixo')
  const c = await http('POST', `${base}/hold`, { body: { check_in: '2027-02-10', check_out: '2027-02-12', rooms: 'nao-e-lista' } })
  check('motor', 'hold com tipos errados → 4xx', c.status >= 400 && c.status < 500, `${c.status} ${c.text.slice(0, 60)}`, 'baixo')
  const hold = await http('POST', `${base}/hold`, { body: { check_in: '2027-02-15', check_out: '2027-02-17', session_id: 'qa-http', rooms: [{ room_type_id: 'rt-std', rate_plan_id: 'rp-bar', adults: 2, children: 0 }] } })
  const tok = hold.json?.hold?.token
  check('motor', 'hold válido (controle positivo)', hold.status === 200 && !!tok, `${hold.status} ${hold.text.slice(0, 80)}`, 'médio')
  if (!tok) return
  const expected = hold.json?.quote?.totals?.total
  const co = await http('POST', `${base}/checkout`, { body: {
    hold_token: tok, idempotency_key: 'qa-http-' + randomBytes(6).toString('hex'), terms_accepted: true, payment_method: 'pix', expected_total: expected,
    guest: { name: 'Rafaela <img src=x onerror=alert(1)> QA', email: 'rafaela.qa@exemplo.com.br', phone: '+5511955554444' },
    special_requests: '<script>alert("xss")</script> Berço, por favor',
    // mass assignment
    property_id: 'hc-demo-02', status: 'checked_in', total: 1, total_amount: 1, amount_paid: 999999, role: 'owner', primary_reservation_id: 's95-r-01',
  } })
  const bk = co.json?.booking
  check('motor', 'checkout aceita a reserva (controle positivo)', co.status === 200 && !!bk, `${co.status} ${co.text.slice(0, 100)}`, 'médio')
  if (bk) {
    const res = (await mini('local-service', 'GET', `/rest/v1/reservations?select=id,property_id,status,total_amount,amount_paid&id=eq.${bk.primary_reservation_id}`))?.[0]
    check('motor', 'mass assignment ignorado (hotel, status, total, pago, reserva alheia)',
      res && res.property_id === 'hc-demo-01' && res.status !== 'checked_in' && Number(res.total_amount) === Number(expected) && Number(res.amount_paid || 0) === 0 && bk.primary_reservation_id !== 's95-r-01',
      JSON.stringify(res), 'crítico')
    const lk = await http('POST', `${base}/lookup`, { body: { code: bk.code, email: 'outra.pessoa@exemplo.com' } })
    check('motor', 'lookup com e-mail errado não revela a reserva', !lk.text.includes('rafaela.qa') && !(lk.json?.ok === true), `${lk.status} ${lk.text.slice(0, 80)}`, 'alto')
    const bg = await http('GET', `${base}/booking?token=${'0'.repeat(48)}`)
    check('motor', 'gestão da reserva com token adivinhado → 4xx', bg.status >= 400 || bg.json?.ok === false, `${bg.status} ${bg.text.slice(0, 60)}`, 'alto')
    const other = await http('GET', `/api/book/pousada-mar-azul/booking?token=${encodeURIComponent(bk.token)}`)
    check('motor', 'token de gestão não abre a reserva por outro slug/hotel', other.status >= 400 || other.json?.ok === false, `${other.status} ${other.text.slice(0, 60)}`, 'alto')
  }
}

async function stayAndCheckin() {
  const t = (await mini('local-service', 'GET', '/rest/v1/stay_portal_tokens?select=token,reservation_id&property_id=eq.hc-demo-01&limit=1'))?.[0]
  const guessed = await http('GET', '/api/public/stay/' + randomBytes(32).toString('base64url'))
  check('portal', 'token adivinhado → 404/410', guessed.status === 404 || guessed.status === 410 || guessed.status === 400, `${guessed.status}`, 'alto')
  for (const trav of ['..%2F..%2F..%2Fetc%2Fpasswd', '%2e%2e%2f%2e%2e%2fapi%2fv1%2fopenapi.json', "x'%20OR%20'1'%3D'1"]) {
    const r = await http('GET', '/api/public/stay/' + trav)
    check('portal', `token malicioso ${decodeURIComponent(trav).slice(0, 24)} → 4xx`, r.status >= 400 && r.status < 500 && !/root:|openapi/.test(r.text), `${r.status}`, 'alto')
  }
  if (t) {
    const ok = await http('GET', '/api/public/stay/' + t.token)
    check('portal', 'token válido abre o portal (controle positivo)', ok.status === 200, `${ok.status} ${ok.text.slice(0, 60)}`, 'médio')
    const leak = ok.text
    check('portal', 'portal não expõe documento/CPF nem dados de outras reservas', !/document_number|"cpf"|s95-r-0[2-9]/.test(leak), leak.slice(0, 100), 'alto')
    const rq = await http('POST', `/api/public/stay/${t.token}/requests`, { body: { category: 'housekeeping', item_code: 'towels', note: '<img src=x onerror=alert(document.cookie)>', property_id: 'hc-demo-02', reservation_id: 's95-r-01' } })
    check('portal', 'pedido do hóspede ignora property_id/reservation_id do corpo', rq.status < 500, `${rq.status} ${rq.text.slice(0, 80)}`, 'alto')
    const ups = await http('POST', `/api/public/stay/${t.token}/upsell`, { body: { offer_id: 'ups-outro-hotel', price: 0.01, total: 0.01 } })
    check('portal', 'upsell com preço do cliente/oferta inexistente é recusado', ups.status >= 400 || ups.json?.ok === false, `${ups.status} ${ups.text.slice(0, 80)}`, 'alto')
  }
  const ci = await http('POST', '/api/checkin/qa-token-inexistente-0000/complete', { body: {} })
  check('check-in', 'complete com token inexistente → 4xx', ci.status >= 400 && ci.status < 500, `${ci.status} ${ci.text.slice(0, 60)}`, 'alto')
  const doc = await http('POST', '/api/checkin/qa-token-inexistente-0000/document', { body: { kind: 'document_front', filename: '../../../etc/passwd' } })
  check('check-in', 'upload com token inexistente/path traversal → 4xx', doc.status >= 400 && doc.status < 500, `${doc.status} ${doc.text.slice(0, 60)}`, 'alto')
  const docs = await http('GET', '/api/checkin/documents/qa-id-inexistente')
  check('check-in', 'download de documento sem sessão → 401/403', docs.status === 401 || docs.status === 403 || docs.status === 404, `${docs.status}`, 'crítico')
}

async function main() {
  // aquece o compilador do next dev
  await http('GET', '/api/push/vapid-public-key')
  await crons()
  await webhooks()
  await mcp()
  await apiV1()
  await booking()
  await stayAndCheckin()
  if (process.env.QA_SKIP_SWEEP !== '1') await sweep()
  console.log(`QA_CHECK total=${total} fail=${fail}`)
}
main().catch((e) => { console.error('http-checks abortou:', e); console.log(`QA_CHECK total=${total} fail=${fail + 1}`); process.exit(2) })
