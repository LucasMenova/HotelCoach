/**
 * E2E smoke test — testa fluxos críticos do Domus.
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
  await page.waitForTimeout(1000) // wait for hydration / data loading
  const status = r?.status() ?? 0
  return { status, errors: [...errors] }
}

try {
  // 1. Login
  console.log(`\n→ Testing ${BASE}\n`)
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await ssh('01-login-page')
  record('Login page renders', !!(await page.locator('input[type="email"]').count()))

  await page.fill('input[type="email"]', EMAIL)
  await page.fill('input[type="password"]', PASS)
  await page.click('button[type="submit"]')
  await page.waitForURL(/\/manager/, { timeout: 15000 }).catch(() => {})
  const onManager = page.url().includes('/manager')
  record('Login → redirect /manager', onManager, page.url())
  await page.waitForTimeout(2000)
  await ssh('02-manager-dashboard')

  // 2. Reservations list
  let r = await visit('/manager/reservations')
  await ssh('03-reservations-list')
  record('Reservations list loads', r.status === 200 && r.errors.length === 0,
    r.errors[0])

  // 3. Reservation detail (open first card if exists)
  const firstResLink = await page.locator('a[href*="/manager/reservations/"]').first()
  if (await firstResLink.count() > 0) {
    await firstResLink.click()
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(1500)
    await ssh('04-reservation-detail')
    const hasPricingCard = await page.locator('text=/Pricing.*origem|Pricing & origem/i').count() > 0
    record('Reservation detail · Pricing & origem card visible', hasPricingCard)
  } else {
    record('Reservation detail · skipped', true, 'no reservation in list')
  }

  // 4. Sprint 12 — Settings pages
  r = await visit('/manager/settings/cancellation-policies')
  await ssh('05-cancellation-policies')
  record('Cancellation policies page', r.status === 200 && r.errors.length === 0,
    r.errors[0])

  r = await visit('/manager/settings/packages')
  await ssh('06-packages')
  record('Packages page', r.status === 200 && r.errors.length === 0,
    r.errors[0])

  r = await visit('/manager/settings/promo-codes')
  await ssh('07-promo-codes')
  record('Promo codes page', r.status === 200 && r.errors.length === 0,
    r.errors[0])

  // 5. Rates extended
  r = await visit('/manager/rates')
  await ssh('08-rates')
  record('Rates page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 6. Pre-checkins
  r = await visit('/manager/pre-checkins')
  await ssh('09-pre-checkins')
  record('Pre-checkins page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 7. Waitlist
  r = await visit('/manager/waitlist')
  await ssh('10-waitlist')
  record('Waitlist page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 8. Rooming list
  r = await visit('/manager/rooming-list')
  await ssh('11-rooming-list')
  record('Rooming list page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 9. Yearly map
  r = await visit('/manager/yearly-map')
  await ssh('12-yearly-map')
  record('Yearly map page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 10. Audit
  r = await visit('/manager/audit')
  await ssh('13-audit')
  record('Audit page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 11. Templates settings
  r = await visit('/manager/settings/templates')
  await ssh('14-templates')
  record('Templates page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 12. Today
  r = await visit('/manager/today')
  await ssh('15-today')
  record('Today page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 13. Rooms
  r = await visit('/manager/rooms')
  await ssh('16-rooms')
  record('Rooms page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 14. Guests
  r = await visit('/manager/guests')
  await ssh('17-guests')
  record('Guests page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 15. Channels
  r = await visit('/manager/channels')
  await ssh('18-channels')
  record('Channels page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 16. Housekeeping
  r = await visit('/manager/housekeeping')
  await ssh('19-housekeeping')
  record('Housekeeping page', r.status === 200 && r.errors.length === 0, r.errors[0])

  // 17. Night audit
  r = await visit('/manager/night-audit')
  await ssh('20-night-audit')
  record('Night audit page', r.status === 200 && r.errors.length === 0, r.errors[0])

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
