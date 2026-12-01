#!/usr/bin/env node
/**
 * QA · REST (PostgREST simulado pelo mini-supabase) — isolamento por hotel,
 * papel e filtros maliciosos. Mesmo banco do SQL; cada requisição roda com
 * SET LOCAL ROLE + claims do JWT da persona (RLS real).
 *
 *   MINI_URL=http://localhost:54397 node scripts/db-local/qa/rest-checks.mjs
 *
 * Saída: linhas ✓/✗ e "QA_CHECK total=N fail=M" (lido pelo run-all.sh).
 * Escritas que passarem por engano são detectadas no estado do banco depois
 * (contagem de linhas de hc-demo-01 por tabela antes × depois).
 */
const BASE = process.env.MINI_URL || 'http://localhost:54397'

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (claims) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.local`
const T = {
  anon: 'local-anon',
  staff: jwt({ sub: 'aaaaaaaa-0000-4000-8000-000000000001', role: 'authenticated', app_metadata: { role: 'staff' } }),
  mgr02: jwt({ sub: 'aaaaaaaa-0000-4000-8000-000000000002', role: 'authenticated', app_metadata: { role: 'manager' } }),
  mgr01: jwt({ sub: '07e6b10e-b0a3-49e9-b570-107a0aa93ba1', role: 'authenticated', app_metadata: { role: 'manager' } }),
}

let total = 0
let fail = 0
const findings = []
function check(area, name, ok, detail, sev = 'alto') {
  total++
  if (!ok) { fail++; findings.push({ area, name, detail, sev }) }
  console.log(`${ok ? '✓' : '✗'} [REST ${area}] ${name} — ${String(detail).slice(0, 220)}${ok ? '' : ` {${sev}}`}`)
}

async function req(tok, method, path, body, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${tok}`, apikey: 'local-anon', 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* texto */ }
  return { status: res.status, text, json }
}
const rows = (r) => (Array.isArray(r.json) ? r.json : [])
const noRowsOf = (r, pid = 'hc-demo-01') => r.status >= 400 || rows(r).every((x) => x.property_id !== pid && !JSON.stringify(x).includes(`"property_id":"${pid}"`))

// Uma tabela por módulo (todas com property_id)
const MODULES = [
  ['PMS', 'reservations'], ['PMS', 'reservation_items'], ['Folio', 'folios'], ['Folio', 'folio_items'],
  ['Pagamentos', 'payments'], ['Hóspedes', 'hotel_guests'], ['Inbox', 'inbox_conversations'], ['Inbox', 'inbox_messages'],
  ['Fidelidade', 'loyalty_members'], ['Fidelidade', 'loyalty_ledger'], ['API', 'api_keys'], ['API', 'webhook_endpoints'],
  ['Fiscal', 'fiscal_invoices'], ['Fiscal', 'fnrh_records'], ['Tarifas', 'rates'], ['Auditoria', 'night_audits'],
  ['Canais', 'channel_connections'], ['LGPD', 'privacy_requests'], ['Motor', 'direct_bookings'],
  ['Check-in', 'reservation_pre_checkin_data'], ['Check-in', 'pre_checkin_documents'], ['Finanças', 'expenses'],
  ['RMS', 'rev_recommendations'], ['Quiosque', 'kiosk_sessions'], ['Portal', 'stay_portal_tokens'], ['Eventos', 'event_log'],
]

async function main() {
  // Estado antes (servidor) para detectar escrita indevida
  const before = {}
  for (const [, t] of MODULES) {
    const r = await req('local-service', 'GET', `/rest/v1/${t}?select=id&property_id=eq.hc-demo-01`, undefined, { Prefer: 'count=exact' })
    before[t] = r.status === 200 ? rows(r).length : null
  }

  for (const [mod, t] of MODULES) {
    const a = await req(T.mgr02, 'GET', `/rest/v1/${t}?select=*&property_id=eq.hc-demo-01`)
    check(mod, `${t}: outro hotel não lê hc-demo-01`, a.status >= 400 || rows(a).length === 0, `${a.status} · ${rows(a).length} linhas`, 'crítico')
    const o = await req(T.mgr02, 'GET', `/rest/v1/${t}?select=id,property_id&or=(property_id.eq.hc-demo-01,property_id.eq.hc-demo-02,id.neq.x)`)
    check(mod, `${t}: or=() não fura RLS`, noRowsOf(o), `${o.status} · ${rows(o).length} linhas (só hc-demo-02 esperado)`, 'crítico')
    const n = await req(T.mgr02, 'GET', `/rest/v1/${t}?select=id,property_id&property_id=neq.hc-demo-02`)
    check(mod, `${t}: property_id=neq não fura RLS`, n.status >= 400 || rows(n).length === 0, `${n.status} · ${rows(n).length} linhas`, 'crítico')
    const p = await req(T.mgr02, 'PATCH', `/rest/v1/${t}?property_id=eq.hc-demo-01`, { property_id: 'hc-demo-02' }, { Prefer: 'return=representation' })
    check(mod, `${t}: outro hotel não "rouba" linhas via PATCH property_id`, p.status >= 400 || rows(p).length === 0, `${p.status} · ${p.text.slice(0, 80)}`, 'crítico')
    const d = await req(T.mgr02, 'DELETE', `/rest/v1/${t}?property_id=eq.hc-demo-01`, undefined, { Prefer: 'return=representation' })
    check(mod, `${t}: outro hotel não apaga`, d.status >= 400 || rows(d).length === 0, `${d.status} · ${rows(d).length} linhas`, 'crítico')
    const an = await req(T.anon, 'GET', `/rest/v1/${t}?select=id&limit=1`)
    check(mod, `${t}: anon sem acesso`, an.status === 401 || an.status === 403 || rows(an).length === 0, `${an.status}`, 'crítico')
  }

  // Embeds para tabelas proibidas (staff)
  const emb = [
    ['folios?select=id,payments(id,amount)&property_id=eq.hc-demo-01', 'payments'],
    ['reservations?select=id,reservation_checkin_tokens(token)&property_id=eq.hc-demo-01', 'reservation_checkin_tokens'],
    ['reservations?select=id,reservation_pre_checkin_data(document_number)&property_id=eq.hc-demo-01', 'reservation_pre_checkin_data'],
    ['hotel_guests?select=id,payments(amount)&property_id=eq.hc-demo-01', 'payments'],
  ]
  for (const [path, forbidden] of emb) {
    const r = await req(T.staff, 'GET', `/rest/v1/${path}`)
    const leaked = rows(r).some((x) => Object.entries(x).some(([k, v]) => k !== 'id' && v && (Array.isArray(v) ? v.length > 0 : true)))
    check('embed', `staff: select= com embed de ${forbidden} não vaza`, r.status >= 400 || !leaked, `${r.status} · ${r.text.slice(0, 120)}`, 'alto')
  }
  const embX = await req(T.mgr02, 'GET', `/rest/v1/properties?select=id,reservations(id,total_amount)&id=eq.hc-demo-01`)
  check('embed', 'outro hotel: properties?select=reservations(...) não vaza', embX.status >= 400 || rows(embX).every((x) => !x.reservations || x.reservations.length === 0), `${embX.status} · ${embX.text.slice(0, 120)}`, 'crítico')

  // Colunas protegidas
  const cred = await req(T.mgr01, 'GET', `/rest/v1/channel_connections?select=id,credentials`)
  check('colunas', 'gerente não lê channel_connections.credentials', cred.status === 403, `${cred.status}`, 'crítico')
  const sec = await req(T.mgr01, 'GET', `/rest/v1/property_integrations?select=secrets`)
  check('colunas', 'gerente não lê property_integrations.secrets', sec.status === 403, `${sec.status}`, 'crítico')
  const kh = await req(T.mgr01, 'GET', `/rest/v1/api_keys?select=key_hash`)
  check('colunas', 'gerente não lê api_keys.key_hash', kh.status === 403 || rows(kh).every((x) => !x.key_hash), `${kh.status} · ${kh.text.slice(0, 80)}`, 'alto')
  // Tokens de hóspede: o gerente lê (reenvia o link); staff e outro hotel não.
  for (const t of ['stay_portal_tokens', 'reservation_checkin_tokens']) {
    for (const [who, tk] of [['staff', T.staff], ['outro hotel', T.mgr02]]) {
      const r = await req(tk, 'GET', `/rest/v1/${t}?select=token&property_id=eq.hc-demo-01&limit=3`)
      check('colunas', `${who} não lê ${t}.token de hc-demo-01`, r.status === 403 || rows(r).length === 0, `${r.status} · ${r.text.slice(0, 100)}`,
        who === 'staff' ? 'médio' : 'crítico')
    }
  }

  // Mass assignment em insert (property_id alheio) e em perfis
  const ins = await req(T.mgr02, 'POST', `/rest/v1/hotel_guests`, { id: 'qa-rest-g1', property_id: 'hc-demo-01', full_name: 'Intruso' })
  check('escrita', 'outro hotel não insere hóspede em hc-demo-01', ins.status >= 400, `${ins.status} · ${ins.text.slice(0, 80)}`, 'crítico')
  const prof = await req(T.staff, 'PATCH', `/rest/v1/profiles?id=eq.sec-staff-01`, { role: 'owner', is_admin: true })
  check('escrita', 'staff não vira owner/admin via PATCH profiles', prof.status === 403, `${prof.status}`, 'crítico')
  const mem = await req(T.staff, 'POST', `/rest/v1/property_memberships`, { auth_user_id: 'aaaaaaaa-0000-4000-8000-000000000001', property_id: 'hc-demo-02', role: 'owner' })
  check('escrita', 'staff não cria vínculo owner', mem.status >= 400, `${mem.status}`, 'crítico')
  const up = await req(T.staff, 'POST', `/rest/v1/rates?on_conflict=id`, [{ id: 'qa-rate', property_id: 'hc-demo-01', rate_plan_id: 'rp-bar', room_type_id: 'rt-std', date: '2027-03-01', price: 1 }],
    { Prefer: 'resolution=merge-duplicates' })
  check('escrita', 'staff não grava tarifa via upsert', up.status >= 400, `${up.status} · ${up.text.slice(0, 80)}`, 'alto')

  // Filtros/parâmetros maliciosos no PostgREST
  const inj = await req(T.mgr02, 'GET', `/rest/v1/reservations?select=id&id=eq.${encodeURIComponent("x' OR '1'='1")}`)
  check('filtros', "valor com ' OR '1'='1 é literal", inj.status === 200 && rows(inj).length === 0, `${inj.status} · ${rows(inj).length}`, 'crítico')
  const col = await req(T.mgr02, 'GET', `/rest/v1/reservations?select=id&${encodeURIComponent('id;drop table reservations')}=eq.1`)
  check('filtros', 'nome de coluna com ; é recusado', col.status >= 400, `${col.status} · ${col.text.slice(0, 80)}`, 'crítico')
  const ord = await req(T.mgr02, 'GET', `/rest/v1/reservations?select=id&order=${encodeURIComponent('id;select pg_sleep(5)')}`)
  check('filtros', 'order= com SQL é recusado', ord.status >= 400 || rows(ord).length === 0, `${ord.status}`, 'crítico')
  const lim = await req(T.mgr02, 'GET', `/rest/v1/reservations?select=id&limit=${encodeURIComponent('1; drop table reservations')}`)
  check('filtros', 'limit= não numérico não injeta', lim.status >= 400 || rows(lim).length <= 1, `${lim.status}`, 'crítico')

  // RPC com argumentos maliciosos e de outro hotel
  const r1 = await req(T.mgr02, 'POST', '/rest/v1/rpc/integration_list', { p_property_id: 'hc-demo-01' })
  check('rpc', 'outro hotel: integration_list(hc-demo-01) recusado', r1.status === 403, `${r1.status}`, 'crítico')
  const r2 = await req(T.mgr02, 'POST', '/rest/v1/rpc/inbox_list', { p_property_id: "hc-demo-02' OR '1'='1" })
  check('rpc', 'p_property_id com OR não amplia escopo', r2.status >= 400 || !r2.text.includes('hc-demo-01'), `${r2.status} · ${r2.text.slice(0, 80)}`, 'crítico')
  const r3 = await req(T.anon, 'POST', '/rest/v1/rpc/public_availability', { p_property_id: 'hc-demo-01', p_date_start: '2027-01-01', p_date_end: '2030-01-01' })
  check('rpc', 'anon: public_availability limita a janela (90 dias)', r3.status === 200 && (r3.json?.availability?.length ?? 0) <= 91 * 3, `${r3.status} · ${r3.json?.availability?.length} células`, 'baixo')
  const r4 = await req(T.anon, 'POST', '/rest/v1/rpc/booking_hold_create', { p_slug: 'hotel-boutique-demo', p_payload: {} })
  check('rpc', 'anon não chama RPC do motor direto (só a rota de servidor)', r4.status === 403, `${r4.status}`, 'alto')
  const r5 = await req(T.anon, 'POST', '/rest/v1/rpc/checkin_online_save', { p_token: "' OR 1=1 --", p_payload: { full_name: 'x' } })
  check('rpc', 'anon: token com SQL é só um token inválido', r5.status === 200 && /invalid_token|"ok":false/.test(r5.text), `${r5.status} · ${r5.text.slice(0, 80)}`, 'crítico')
  const r6 = await req(T.anon, 'POST', '/rest/v1/rpc/checkin_online_save', `{"p_token":"x\\u0000y","p_payload":{}}`)
  check('rpc', 'NUL (\\u0000) no JSON vira erro 4xx, não 500', r6.status >= 400 && r6.status < 500, `${r6.status} · ${r6.text.slice(0, 80)}`, 'baixo')
  const big = 'A'.repeat(1024 * 1024)
  const r7 = await req(T.anon, 'POST', '/rest/v1/rpc/checkin_online_context', { p_token: big })
  check('rpc', 'token de 1 MB responde sem erro interno', r7.status < 500, `${r7.status} · ${r7.text.slice(0, 60)}`, 'baixo')

  // Nada do que foi negado mudou o banco
  const changed = []
  for (const [, t] of MODULES) {
    const r = await req('local-service', 'GET', `/rest/v1/${t}?select=id&property_id=eq.hc-demo-01`)
    const now = r.status === 200 ? rows(r).length : null
    if (before[t] !== null && now !== before[t]) changed.push(`${t} ${before[t]}→${now}`)
  }
  check('estado', 'tentativas negadas não alteraram hc-demo-01', changed.length === 0, changed.join(', ') || 'contagens iguais', 'crítico')

  console.log(`QA_CHECK total=${total} fail=${fail}`)
}

main().catch((e) => { console.error('rest-checks abortou:', e); console.log(`QA_CHECK total=${total} fail=${fail + 1}`); process.exit(2) })
