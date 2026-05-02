import { chromium } from 'playwright'

const BASE = 'http://localhost:3000'
const EMAIL = 'lucas@hotelcoach.dev'
const PASS = 'HotelCoach2026!'
const SUPABASE_URL = 'https://ymqzvsfxwesqahburpvr.supabase.co'
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InltcXp2c2Z4d2VzcWFoYnVycHZyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY4ODA1NzEsImV4cCI6MjA5MjQ1NjU3MX0.wNKBZfvBzXCvQ6oI5u9n7KfQM3L9tLgojl-_RhRLy2s'

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })

// Auth
const authRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
  body: JSON.stringify({ email: EMAIL, password: PASS }),
})
const authData = await authRes.json()
const projectRef = SUPABASE_URL.replace('https://', '').split('.')[0]
const cookieValue = JSON.stringify({
  access_token: authData.access_token, refresh_token: authData.refresh_token,
  expires_at: Math.floor(Date.now() / 1000) + (authData.expires_in || 3600),
  expires_in: authData.expires_in || 3600, token_type: 'bearer', user: authData.user,
})
await ctx.addCookies([{
  name: `sb-${projectRef}-auth-token`,
  value: 'base64-' + Buffer.from(cookieValue).toString('base64'),
  domain: 'localhost', path: '/', sameSite: 'Lax',
}])

const page = await ctx.newPage()

// Empty state — wait for SmartLoader to fade out
await page.goto(`${BASE}/manager/settings/templates`, { waitUntil: 'networkidle' })
// Wait for SmartLoader to fully disappear
await page.waitForSelector('div[data-phase="visible"][aria-hidden="true"]', {
  state: 'detached',
  timeout: 30000,
}).catch(() => {})
await page.waitForTimeout(3000)
await page.screenshot({ path: 'tests/e2e/screenshots/TEMPLATES-empty-collapsed.png' })

// Open placeholders (force click to bypass SmartLoader overlay)
await page.locator('text=/Placeholders disponíveis/i').click({ force: true })
await page.waitForTimeout(500)
await page.screenshot({ path: 'tests/e2e/screenshots/TEMPLATES-empty-expanded.png' })

await browser.close()
console.log('SCREENSHOTS DONE')
