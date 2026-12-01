#!/usr/bin/env node
/**
 * QA · XSS armazenado. Grava payloads em campos de hóspede, inbox, reserva,
 * manutenção, pesquisa e portal (via RPC/REST com a chave de serviço, como
 * chegariam de um canal/hóspede) e abre as telas do app no Chromium
 * (Playwright). Passa se nenhum payload executa (window.__xss continua
 * indefinido, nenhum alert) e o texto aparece escapado na página.
 *
 *   APP_URL=http://localhost:3200 MINI_URL=http://localhost:54397 node scripts/db-local/qa/xss-check.mjs
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const APP = process.env.APP_URL || 'http://localhost:3200'
const MINI = process.env.MINI_URL || 'http://localhost:54397'

let total = 0
let fail = 0
function check(area, name, ok, detail, sev = 'alto') {
  total++
  if (!ok) fail++
  console.log(`${ok ? '✓' : '✗'} [XSS ${area}] ${name} — ${String(detail).replace(/\s+/g, ' ').slice(0, 200)}${ok ? '' : ` {${sev}}`}`)
}
async function svc(method, path, body) {
  const res = await fetch(MINI + path, {
    method,
    headers: { Authorization: 'Bearer local-service', apikey: 'local-anon', 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const t = await res.text()
  try { return { status: res.status, json: JSON.parse(t) } } catch { return { status: res.status, json: t } }
}

const P = {
  img: '<img src=x onerror="window.__xss=(window.__xss||[]).concat(\'img\')">',
  script: '<script>window.__xss=(window.__xss||[]).concat(\'script\')</script>',
  svg: '<svg onload="window.__xss=(window.__xss||[]).concat(\'svg\')"></svg>',
  js: 'javascript:window.__xss=(window.__xss||[]).concat(\'href\')',
}

async function plant() {
  const out = {}
  // Hóspede (CRM, reservas, inbox, painel)
  await svc('PATCH', '/rest/v1/hotel_guests?id=eq.hg-l112-01', { full_name: `Ana ${P.img} Rocha`, notes: `VIP ${P.script}` })
  // Reserva que chega hoje (rooming list, dashboard) — pedido especial vem de canal/motor
  const arr = (await svc('GET', `/rest/v1/reservations?select=id&property_id=eq.hc-demo-01&status=eq.confirmed&order=check_in_date.asc&limit=1`)).json?.[0]
  if (arr) {
    await svc('PATCH', `/rest/v1/reservations?id=eq.${arr.id}`, { special_requests: `Andar alto ${P.svg}`, internal_notes: `Obs ${P.img}` })
    out.reservation = arr.id
  }
  // Inbox: mensagem recebida de um hóspede (entra pelo webhook do WhatsApp/e-mail)
  const ib = await svc('POST', '/rest/v1/rpc/inbox_log_inbound', {
    p_property_id: 'hc-demo-01', p_channel: 'whatsapp', p_phone: '+5511987650101', p_email: null, p_name: `Hóspede ${P.img}`,
    p_subject: null, p_body: `Oi! ${P.script} ${P.img} ${P.svg}`, p_provider: 'meta_cloud', p_provider_message_id: 'wamid.QA-XSS-' + Date.now(),
    p_received_at: new Date().toISOString(), p_metadata: {},
  })
  out.inbox = ib.status
  if (ib.status >= 400) console.log('· inbox_log_inbound:', JSON.stringify(ib.json).slice(0, 160))
  // Manutenção (aberta pelo hóspede via portal / staff)
  await svc('POST', '/rest/v1/maintenance_tickets', [{ id: 'qa-xss-mt-1', property_id: 'hc-demo-01', title: `Chuveiro ${P.img}`, description: P.script, priority: 'medium', status: 'open', area: 'Quarto 101', reported_by: 'lucas', reported_by_name: `Camila ${P.svg}` }])
  // Pesquisa pós-estadia (texto livre do hóspede)
  const sv = (await svc('GET', '/rest/v1/reservation_post_stay_surveys?select=id&property_id=eq.hc-demo-01&limit=1')).json?.[0]
  if (sv) await svc('PATCH', `/rest/v1/reservation_post_stay_surveys?id=eq.${sv.id}`, { feedback: `Ótimo ${P.img}`, status: 'responded', responded_at: new Date().toISOString(), nps_score: 10 })
  // Concorrente do RMS com URL javascript: (campo de link)
  await svc('PATCH', '/rest/v1/rev_competitors?id=eq.cmp-hc01-1', { url: P.js })
  return out
}

async function main() {
  const planted = await plant()
  // Usa o Chromium do Playwright; se a revisão esperada não estiver baixada, cai
  // para QA_CHROMIUM ou um Chromium já instalado na máquina (sem rede).
  const { existsSync, readdirSync } = await import('node:fs')
  const fallbacks = [process.env.QA_CHROMIUM,
    ...(existsSync('/opt/pw-browsers') ? readdirSync('/opt/pw-browsers').filter((d) => /^chromium-\d+$/.test(d)).map((d) => `/opt/pw-browsers/${d}/chrome-linux64/chrome`) : []),
    '/usr/bin/google-chrome', '/usr/bin/chromium'].filter((x) => x && existsSync(x))
  let browser
  try { browser = await chromium.launch() } catch (e) {
    if (!fallbacks.length) throw e
    browser = await chromium.launch({ executablePath: fallbacks[0] })
  }
  const ctx = await browser.newContext()
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('domus_cookie_consent', JSON.stringify({ decidedAt: new Date().toISOString(), functional: true, analytics: false }))
    } catch { /* noop */ }
  })
  const page = await ctx.newPage()
  const dialogs = []
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss() })

  // Login pelo formulário real. Em next dev frio a 1ª compilação demora e o
  // React só escuta o input depois da hidratação: tenta até 4 vezes.
  for (let attempt = 0; attempt < 4 && (attempt === 0 || page.url().includes('/login')); attempt++) {
    await page.goto(`${APP}/login`, { waitUntil: 'domcontentloaded', timeout: 180000 }).catch(() => {})
    for (let i = 0; i < 30; i++) {
      await page.fill('#email', '').catch(() => {})
      await page.type('#email', 'lucas@hotelcoach.dev', { delay: 5 }).catch(() => {})
      await page.fill('#password', '').catch(() => {})
      await page.type('#password', 'qualquer-senha', { delay: 5 }).catch(() => {})
      const enabled = await page.evaluate(() => { const b = document.querySelector('button[type=submit]'); return !!b && !b.hasAttribute('disabled') }).catch(() => false)
      if (enabled) break
      await page.waitForTimeout(2000)
    }
    await page.press('#password', 'Enter').catch(() => {})
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 120000 }).catch(() => {})
  }
  check('login', 'login pelo formulário real', !page.url().includes('/login'), page.url(), 'médio')

  const routes = ['/manager', '/manager/guests', '/manager/inbox', '/manager/reservations', '/manager/rooming-list', '/manager/maintenance',
    '/manager/reviews', '/manager/revenue', '/staff', '/staff/tickets']
  if (planted.reservation) routes.push(`/manager/reservations/${planted.reservation}`)
  for (const r of routes) {
    let status = 0
    try {
      // next dev pode abortar a navegação no meio de uma recompilação: tenta de novo
      const resp = await page.goto(APP + r, { waitUntil: 'domcontentloaded', timeout: 180000 })
        .catch(() => page.waitForTimeout(3000).then(() => page.goto(APP + r, { waitUntil: 'domcontentloaded', timeout: 180000 })))
      status = resp?.status() ?? 0
      await page.waitForTimeout(3500)
      // abre a primeira conversa da inbox / clica links de concorrente para provar o href
      if (r === '/manager/inbox') await page.locator('text=Oi!').first().click({ timeout: 3000 }).catch(() => {})
    } catch (e) {
      check('tela', `${r} carrega`, false, String(e).slice(0, 100), 'baixo')
      continue
    }
    const xss = await page.evaluate(() => window.__xss || null)
    const html = await page.content()
    const rawTag = /<img src="?x"? onerror=|<svg onload=|<script>window\.__xss/.test(html.replace(/&lt;|&gt;|&quot;/g, ''))
      ? /<img[^>]+onerror="window\.__xss/.test(html) || /<svg[^>]+onload="window\.__xss/.test(html) || /<script>window\.__xss/.test(html)
      : false
    const hrefJs = await page.evaluate(() => Array.from(document.querySelectorAll('a[href^="javascript:"]')).map((a) => a.getAttribute('href')).slice(0, 3))
    check('tela', `${r}: nenhum payload executa nem vira tag (status ${status})`, !xss && !rawTag && dialogs.length === 0 && hrefJs.length === 0,
      `__xss=${JSON.stringify(xss)} tag_crua=${rawTag} alerts=${dialogs.length} href_javascript=${JSON.stringify(hrefJs)}`, 'alto')
  }
  // O payload precisa aparecer como TEXTO em pelo menos uma tela (prova de que foi renderizado e escapado)
  await page.goto(APP + '/manager/guests', { waitUntil: 'domcontentloaded', timeout: 180000 })
  await page.waitForTimeout(3000)
  const visible = await page.evaluate(() => document.body.innerText.includes('onerror='))
  check('tela', 'payload aparece escapado como texto (CRM)', visible, visible ? 'texto "<img … onerror=…>" visível' : 'payload não apareceu na tela (não prova escape)', 'baixo')
  await browser.close()
  console.log(`QA_CHECK total=${total} fail=${fail}`)
}
main().catch((e) => { console.error('xss-check abortou:', e); console.log(`QA_CHECK total=${total} fail=${fail + 1}`); process.exit(2) })
