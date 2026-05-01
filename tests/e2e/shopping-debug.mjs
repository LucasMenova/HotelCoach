import { chromium } from 'playwright'

const BASE = 'http://localhost:3000'
const EMAIL = 'lucas@hotelcoach.dev'
const PASS = 'HotelCoach2026!'
const SUPABASE_URL = 'https://ymqzvsfxwesqahburpvr.supabase.co'
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InltcXp2c2Z4d2VzcWFoYnVycHZyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY4ODA1NzEsImV4cCI6MjA5MjQ1NjU3MX0.wNKBZfvBzXCvQ6oI5u9n7KfQM3L9tLgojl-_RhRLy2s'

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext()
const page = await ctx.newPage()

page.on('console', msg => console.log(`[${msg.type()}]`, msg.text()))
page.on('pageerror', err => console.log('PAGEERROR:', err.message, err.stack))

// Auth
const authRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
  body: JSON.stringify({ email: EMAIL, password: PASS }),
})
const authData = await authRes.json()
const projectRef = SUPABASE_URL.replace('https://', '').split('.')[0]
const cookieValue = JSON.stringify({
  access_token: authData.access_token,
  refresh_token: authData.refresh_token,
  expires_at: Math.floor(Date.now() / 1000) + (authData.expires_in || 3600),
  expires_in: authData.expires_in || 3600,
  token_type: 'bearer',
  user: authData.user,
})
const encoded = 'base64-' + Buffer.from(cookieValue).toString('base64')
await ctx.addCookies([{
  name: `sb-${projectRef}-auth-token`,
  value: encoded,
  domain: 'localhost', path: '/', httpOnly: false, secure: false, sameSite: 'Lax',
}])

console.log('\n=== Visiting /manager/shopping ===')
const r = await page.goto(`${BASE}/manager/shopping`, { waitUntil: 'networkidle', timeout: 30000 })
console.log('Status:', r?.status(), 'URL:', page.url())
await page.waitForTimeout(3000)
const text = await page.content()
console.log('Has error?', text.includes('Application error') || text.includes('client-side exception'))
await page.screenshot({ path: 'tests/e2e/screenshots/SHOPPING-DEBUG.png' })

await browser.close()
