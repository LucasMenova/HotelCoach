// Server component that pings the 3 live-ness surfaces and renders a
// compact traffic-light row. Used on the admin home so an operator can
// see at a glance whether the main app + DB + edge functions are reachable
// without having to switch tabs.
//
// Checks (3s timeout each, run in parallel):
//   1. App       — ${NEXT_PUBLIC_CASA_COACH_URL}/login (must 200 or 3xx)
//   2. DB        — Supabase REST event_log HEAD (must 200)
//   3. Services  — platform edge function GET / (must 200)
//
// Rendering rules:
//   - all 3 ok          → green "Online"
//   - exactly 1 down    → amber "Degraded — <what>"
//   - 2+ down           → red "Offline"
//
// Runs on every request (the Home page is force-dynamic), so a tab
// refresh is the manual "retry". Cached for 0s.

import Link from 'next/link'

// Aceita NEXT_PUBLIC_DOMUS_URL (nome novo) ou NEXT_PUBLIC_CASA_COACH_URL
// (nome legado, mantido enquanto Vercel/.env não migra). Tira o legado
// quando todos os ambientes tiverem o nome novo.
const APP_URL =
  process.env.NEXT_PUBLIC_DOMUS_URL ||
  process.env.NEXT_PUBLIC_CASA_COACH_URL ||
  'http://localhost:3000'
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try {
    return await p
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

async function checkApp(): Promise<boolean> {
  const r = await withTimeout(
    fetch(`${APP_URL}/login`, { method: 'HEAD', cache: 'no-store', redirect: 'manual' }),
    3000,
  )
  if (!r) return false
  // Both 200 (page) and 3xx (Next.js redirect) count as alive
  return r.status >= 200 && r.status < 400
}

async function checkDb(): Promise<boolean> {
  // PostgREST root always returns 401 regardless of keys — it's not a valid
  // healthcheck surface. Probe a universal table instead with HEAD+limit=0,
  // which returns 200 as long as (1) the row API is reachable and (2) the
  // publishable key is valid. event_log is universal and RLS-scoped to
  // admin/auth users, so this is cheap.
  const r = await withTimeout(
    fetch(`${SUPABASE_URL}/rest/v1/event_log?limit=0`, {
      method: 'HEAD',
      headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${PUBLISHABLE_KEY}` },
      cache: 'no-store',
    }),
    3000,
  )
  return Boolean(r?.ok)
}

async function checkServices(): Promise<boolean> {
  // platform GET / returns { service, status, version }. A 200 means every
  // shared module (auth/db/events/cors) loaded cleanly, which is a decent
  // proxy for the whole edge-function fleet. If platform is up and other
  // services share the same infra, they're almost always up too.
  //
  // NOTE: Supabase edge functions return 404 to HEAD requests regardless
  // of whether the handler exists, so we have to send a GET (the body is
  // tiny — ~60 bytes — so the difference doesn't matter in practice).
  const r = await withTimeout(
    fetch(`${SUPABASE_URL}/functions/v1/platform`, {
      method: 'GET',
      headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${PUBLISHABLE_KEY}` },
      cache: 'no-store',
    }),
    3000,
  )
  return Boolean(r?.ok)
}

function Dot({ ok, label, href }: { ok: boolean; label: string; href?: string }) {
  // Sage for ok, clay-500 for down. Subtle pulse on the good state so the
  // row feels alive without being noisy.
  const dotClass = ok
    ? 'bg-sage-500 shadow-[0_0_0_3px_rgba(31, 92, 94,0.12)] animate-pulse'
    : 'bg-clay-500 shadow-[0_0_0_3px_rgba(176,107,67,0.18)]'
  const content = (
    <span className="inline-flex items-center gap-1.5">
      <span className={`w-2 h-2 rounded-full ${dotClass}`} />
      <span className={`font-mono text-[11px] ${ok ? 'text-ink-400' : 'text-clay-500'}`}>
        {label}
      </span>
    </span>
  )
  if (href) {
    return (
      <Link href={href} className="hover:opacity-80 transition-opacity">
        {content}
      </Link>
    )
  }
  return content
}

export async function HealthBadge() {
  const [appOk, dbOk, fnOk] = await Promise.all([checkApp(), checkDb(), checkServices()])
  const downCount = [appOk, dbOk, fnOk].filter((v) => !v).length

  const summaryLabel =
    downCount === 0 ? 'Online' : downCount === 1 ? 'Degradado' : 'Offline'
  const summaryTone =
    downCount === 0
      ? 'bg-sage-500 shadow-[0_0_0_3px_rgba(31, 92, 94,0.12)] animate-pulse'
      : downCount === 1
      ? 'bg-clay-300 shadow-[0_0_0_3px_rgba(217, 98, 28,0.18)]'
      : 'bg-clay-500 shadow-[0_0_0_3px_rgba(176,107,67,0.24)]'

  return (
    <div className="flex items-center gap-4 flex-wrap">
      <span className="inline-flex items-center gap-2">
        <span className={`w-2.5 h-2.5 rounded-full ${summaryTone}`} />
        <span className="cc-kicker">{summaryLabel}</span>
      </span>
      <span className="h-3 w-px bg-bone-300" aria-hidden />
      <Dot ok={appOk} label="app" />
      <Dot ok={dbOk} label="db" />
      <Dot ok={fnOk} label="services" href="/engineering" />
    </div>
  )
}
