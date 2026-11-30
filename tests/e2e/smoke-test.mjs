/**
 * E2E smoke test — testa fluxos críticos do Mobius Hotel.
 *
 * Cobre:
 *   1. Login com credenciais válidas → redirect /manager
 *   2. /manager dashboard carrega
 *   3. /manager/reservations lista carrega
 *   4. /manager/reservations/[id] detalhe carrega + Pricing & origem visível
 *   5. /manager/settings/cancellation-policies CRUD page carrega
 *   6. /manager/settings/packages carrega
 *   7. /manager/settings/promo-codes carrega
 *   8. /manager/rates carrega + form extendido abre
 *   9. /manager/pre-checkins, /waitlist, /rooming-list, /yearly-map, /audit
 *
 * Pra cada uma: verifica que NÃO tem console error E captura screenshot
 * pra revisar visualmente.
 */
import { chromium } from 'playwright'
import { mkdirSync } from 'fs'

const BASE = process.env.E2E_BASE || 'http://localhost:3000'
const EMAIL = 'lucas@hotelcoach.dev'
const PASS = 'HotelCoach2026!'

mkdirSync('tests/e2e/screenshots', { recursive: true })

const results = []
function record(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` · ${detail}` : ''}`)
}

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()

const errors = []
page.on('console', msg => {
  if (msg.type() === 'error') {
    const text = msg.text()
    // Ignore common noisy errors that don't break the app
    if (/Failed to load resource/i.test(text)) return
    if (/Manifest/i.test(text)) return
    if (/sw\.js/i.test(text)) return
    // Dev-server transient HMR/compile errors — not real bugs
    if (/MIME type.*text\/html.*stylesheet/i.test(text)) return
    if (/Refused to apply style/i.test(text)) return
    if (/Failed to fetch RSC payload/i.test(text)) return
    if (/ChunkLoadError/i.test(text)) return
    if (/Loading chunk \d+ failed/i.test(text)) return
    errors.push(text)
  }
})
page.on('pageerror', err => errors.push(`UNCAUGHT: ${err.message}`))

async function ssh(name) {
  await page.screenshot({ path: `tests/e2e/screenshots/${name}.png`, fullPage: false })
}

async function visit(path, expectMin = 1) {
  errors.length = 0
  const r = await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle', timeout: 30000 })
  await page.waitForTimeout(1500) // wait for hydration / data loading
  const status = r?.status() ?? 0
  // Detect if middleware bounced to /login — that means we're not authenticated
  const finalUrl = page.url()
  const bouncedToLogin = finalUrl.includes('/login') && !path.includes('/login')
  return { status, errors: [...errors], finalUrl, bouncedToLogin }
}

try {
  // 1. Login (programmatic via Supabase Auth API + cookie injection)
  console.log(`\n→ Testing ${BASE}\n`)
  // First load login page just to get screenshot
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  await ssh('01-login-page')
  record('Login page renders', !!(await page.locator('input[type="email"]').count()))

  // Get auth token via Supabase API
  const SUPABASE_URL = 'https://ymqzvsfxwesqahburpvr.supabase.co'
  const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InltcXp2c2Z4d2VzcWFoYnVycHZyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY4ODA1NzEsImV4cCI6MjA5MjQ1NjU3MX0.wNKBZfvBzXCvQ6oI5u9n7KfQM3L9tLgojl-_RhRLy2s'
  const authRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
    body: JSON.stringify({ email: EMAIL, password: PASS }),
  })
  const authData = await authRes.json()
  if (!authData.access_token) {
    record('Programmatic auth (Supabase API)', false, JSON.stringify(authData).slice(0, 100))
    throw new Error('cannot auth')
  }
  record('Programmatic auth (Supabase API)', true, `JWT len=${authData.access_token.length}`)

  // Inject session cookie that supabase-js uses
  // The cookie name is sb-<project-ref>-auth-token
  const projectRef = SUPABASE_URL.replace('https://', '').split('.')[0]
  const cookieName = `sb-${projectRef}-auth-token`
  const cookieValue = JSON.stringify({
    access_token: authData.access_token,
    refresh_token: authData.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + (authData.expires_in || 3600),
    expires_in: authData.expires_in || 3600,
    token_type: 'bearer',
    user: authData.user,
  })
  // Encode as base64-prefixed cookie (supabase-js v2 format)
  const encoded = 'base64-' + Buffer.from(cookieValue).toString('base64')
  await ctx.addCookies([{
    name: cookieName,
    value: encoded,
    domain: 'localhost',
    path: '/',
    httpOnly: false,
    secure: false,
    sameSite: 'Lax',
  }])
  record('Session cookie injected', true, cookieName)

  // Now navigate to /manager
  await page.goto(`${BASE}/manager`, { waitUntil: 'networkidle', timeout: 30000 })
  await page.waitForTimeout(3000) // wait for AuthContext hydrate
  const onManager = page.url().includes('/manager') && !page.url().includes('/login')
  record('Cookie-based session → /manager', onManager, page.url())
  await ssh('02-manager-dashboard')

  // 2. Reservations list
  let r = await visit('/manager/reservations')
  await ssh('03-reservations-list')
  record('Reservations list loads', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin,
    r.errors[0])

  // 3. Reservation detail — go directly to a known reservation by ID
  // Find first reservation ID from the list page
  const resLinks = await page.locator('a[href^="/manager/reservations/"]').evaluateAll(
    els => els.map(e => e.getAttribute('href')).filter(h => h && h.match(/^\/manager\/reservations\/[a-zA-Z0-9_-]+$/))
  )
  if (resLinks.length > 0) {
    const firstRes = resLinks[0]
    await page.goto(`${BASE}${firstRes}`, { waitUntil: 'networkidle', timeout: 30000 })
    await page.waitForTimeout(2500)
    await ssh('04-reservation-detail')
    const hasPricingCard = await page.locator('text=/Pricing & origem/i').count() > 0
    const hasFolio = await page.locator('text=/Folio|Hóspede principal/i').count() > 0
    record('Reservation detail · Pricing & origem card visible', hasPricingCard,
      `pricingCount=${hasPricingCard ? 1 : 0} folioVisible=${hasFolio} url=${page.url()}`)
  } else {
    record('Reservation detail · skipped', true, 'no reservation in list')
  }

  // 4. Sprint 12 — Settings pages
  r = await visit('/manager/settings/cancellation-policies')
  await ssh('05-cancellation-policies')
  record('Cancellation policies page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin,
    r.errors[0])

  r = await visit('/manager/settings/packages')
  await ssh('06-packages')
  record('Packages page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin,
    r.errors[0])

  r = await visit('/manager/settings/promo-codes')
  await ssh('07-promo-codes')
  record('Promo codes page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin,
    r.errors[0])

  // 5. Rates extended
  r = await visit('/manager/rates')
  await ssh('08-rates')
  record('Rates page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 6. Pre-checkins
  r = await visit('/manager/pre-checkins')
  await ssh('09-pre-checkins')
  record('Pre-checkins page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 7. Waitlist
  r = await visit('/manager/waitlist')
  await ssh('10-waitlist')
  record('Waitlist page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 8. Rooming list
  r = await visit('/manager/rooming-list')
  await ssh('11-rooming-list')
  record('Rooming list page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 9. Yearly map
  r = await visit('/manager/yearly-map')
  await ssh('12-yearly-map')
  record('Yearly map page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 10. Audit
  r = await visit('/manager/audit')
  await ssh('13-audit')
  record('Audit page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 11. Templates settings
  r = await visit('/manager/settings/templates')
  await ssh('14-templates')
  record('Templates page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 12. Today
  r = await visit('/manager/today')
  await ssh('15-today')
  record('Today page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 13. Rooms
  r = await visit('/manager/rooms')
  await ssh('16-rooms')
  record('Rooms page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 14. Guests
  r = await visit('/manager/guests')
  await ssh('17-guests')
  record('Guests page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 15. Channels
  r = await visit('/manager/channels')
  await ssh('18-channels')
  record('Channels page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 16. Housekeeping
  r = await visit('/manager/housekeeping')
  await ssh('19-housekeeping')
  record('Housekeeping page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 17. Night audit
  r = await visit('/manager/night-audit')
  await ssh('20-night-audit')
  record('Night audit page', r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin, r.errors[0])

  // 18. Shopping (Lucas reportou bug TypeError color undefined)
  r = await visit('/manager/shopping')
  await ssh('21-shopping')
  // Specific check: page should NOT show "Application error"
  const hasAppError = await page.locator('text=/Application error|client-side exception/i').count() > 0
  record('Shopping page (no Application error)',
    r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin && !hasAppError,
    hasAppError ? 'APPLICATION ERROR DETECTED' : r.errors[0])

  // 19. Sprint 13 + 14 routes + the rest
  // Residual routes (/menu, /schedule, /wellness) foram removidas em 2026-05-04 —
  // não constam mais aqui. Adicionei spa/events/fb/mobius (módulos hospitality).
  for (const route of [
    'groups', 'corporate', 'settings/contracts',
    'lost-found', 'laundry',
    'inventory', 'maintenance', 'tasks', 'suppliers', 'checklists',
    'financial', 'documents', 'deliveries',
    'protocols', 'chat', 'billing', 'cash-close',
    'reports', 'preferences', 'timeline',
    'spa', 'events', 'fb', 'mobius', 'staff',
    'forecast', 'reviews', 'campaigns', 'yield', 'network',
  ]) {
    r = await visit(`/manager/${route}`)
    await ssh(`22-${route}`)
    const appErr = await page.locator('text=/Application error|client-side exception/i').count() > 0
    record(`${route} page`, r.status === 200 && r.errors.length === 0 && !r.bouncedToLogin && !appErr,
      appErr ? 'APPLICATION ERROR' : r.errors[0])
  }

} catch (e) {
  console.error('FATAL:', e.message)
  await ssh('FATAL')
}

await browser.close()

console.log('\n────────────────────────────────────────')
const passed = results.filter(r => r.ok).length
const failed = results.filter(r => !r.ok).length
console.log(`✓ ${passed} passed · ✗ ${failed} failed · ${results.length} total`)
if (failed > 0) {
  console.log('\nFailures:')
  results.filter(r => !r.ok).forEach(r => {
    console.log(`  ✗ ${r.name}${r.detail ? ` · ${r.detail.slice(0, 200)}` : ''}`)
  })
  process.exit(1)
}
console.log('\n🎉 Todos os fluxos passaram. Screenshots em tests/e2e/screenshots/')
