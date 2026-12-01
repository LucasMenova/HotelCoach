// Next.js middleware — server-side auth gate.
//
// Responsibilities:
//   1. Refresh the Supabase session cookie on every request (required for SSR).
//   2. Redirect unauthenticated users trying to access /(owner|manager|staff|settings)
//      to /login?next=<origin>.
//   3. Redirect already-authenticated users trying to access /login or /forgot-password
//      to their role dashboard.
//   4. Block cross-role access (staff hitting /owner/* → /forbidden).
//   5. MFA (TOTP): quem tem fator verificado precisa de sessão AAL2 nas áreas
//      autenticadas (o passo do código fica no /login). Quem não tem fator e
//      cujo papel é exigido pela política do hotel (auth_mfa_policies) vai
//      para /settings/security cadastrar — sem fator e sem política, passa.
//   6. /book/checkin/<token> (rota antiga) → /checkin/<token>, preservando o token.
//
// Role is read from app_metadata.role (só o servidor grava). user_metadata é
// editável pelo próprio usuário (supabase.auth.updateUser) e NÃO é fonte de
// papel: sem app_metadata.role, o papel vem de property_memberships (RLS deixa
// o usuário ler só as próprias linhas) — uma consulta, só nesse caso.
import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'

const PUBLIC_PATHS = ['/login', '/forgot-password', '/reset-password', '/auth/callback', '/forbidden', '/demo', '/privacy', '/terms']
const ROLE_ROOTS = ['/owner', '/manager', '/staff', '/admin']

type AppRole = 'owner' | 'manager' | 'staff' | 'guest'

// Decodifica o JWT pra extrair AAL (Authenticator Assurance Level).
// AAL1 = senha apenas. AAL2 = senha + segundo fator (TOTP, recovery, etc).
// Roles administrativas (owner/admin) podem exigir AAL2.
function getAalFromJwt(jwt: string | undefined): 'aal1' | 'aal2' | null {
  if (!jwt) return null
  try {
    const payloadB64 = jwt.split('.')[1]
    if (!payloadB64) return null
    // base64url → base64
    const b64 = payloadB64.replace(/-/g, '+').replace(/_/g, '/')
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
    const payload = JSON.parse(atob(padded))
    return (payload?.aal as 'aal1' | 'aal2') || null
  } catch {
    return null
  }
}

type VerifiableUser = { factors?: Array<{ status?: string }> | null }

function hasVerifiedFactor(user: VerifiableUser | null): boolean {
  return (user?.factors || []).some((f) => f?.status === 'verified')
}

function safeNext(raw: string | null): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/login')) return null
  return raw
}

// ─── Cache assinado da exigência de MFA ─────────────────────────────
// A política fica no banco (auth_mfa_policies). Para não consultar a cada
// navegação, guardamos o resultado por 5 min num cookie httpOnly assinado
// com HMAC (o usuário não consegue forjar "não obrigatório"). Sem segredo
// configurado, consulta sempre.
const MFA_COOKIE = 'mh_mfa_req'
const MFA_CACHE_SECONDS = 300

function mfaCookieSecret(): string | null {
  return process.env.MH_MFA_COOKIE_SECRET || process.env.SUPABASE_SECRET_KEY || null
}

async function hmacHex(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(`mh-mfa-cookie:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data))
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function readMfaCache(raw: string | undefined, uid: string): Promise<boolean | null> {
  const secret = mfaCookieSecret()
  if (!raw || !secret) return null
  const [cUid, flag, exp, sig] = raw.split('.')
  if (cUid !== uid || (flag !== '0' && flag !== '1') || !exp || !sig) return null
  if (Number(exp) * 1000 < Date.now()) return null
  const expected = await hmacHex(secret, `${cUid}.${flag}.${exp}`)
  return expected === sig ? flag === '1' : null
}

async function writeMfaCache(uid: string, mustEnroll: boolean): Promise<string | null> {
  const secret = mfaCookieSecret()
  if (!secret) return null
  const exp = Math.floor(Date.now() / 1000) + MFA_CACHE_SECONDS
  const payload = `${uid}.${mustEnroll ? '1' : '0'}.${exp}`
  return `${payload}.${await hmacHex(secret, payload)}`
}

function dashboardFor(role: AppRole | null): string {
  if (role === 'owner') return '/owner'
  if (role === 'manager') return '/manager'
  if (role === 'staff') return '/staff'
  return '/'
}

function matchesRoleRoot(pathname: string): string | null {
  for (const root of ROLE_ROOTS) {
    if (pathname === root || pathname.startsWith(`${root}/`)) return root
  }
  return null
}

function canAccess(role: AppRole | null, root: string): boolean {
  if (!role) return false
  // /admin = owner only. Owners see everything else too; managers see
  // manager+staff; staff only staff.
  if (root === '/admin') return role === 'owner'
  if (root === '/owner') return role === 'owner'
  if (root === '/manager') return role === 'owner' || role === 'manager'
  if (root === '/staff') return role === 'owner' || role === 'manager' || role === 'staff'
  return false
}

const ROLE_RANK: Record<AppRole, number> = { owner: 3, manager: 2, staff: 1, guest: 0 }

function isAppRole(v: unknown): v is AppRole {
  return v === 'owner' || v === 'manager' || v === 'staff' || v === 'guest'
}

// Papel confiável: app_metadata.role; senão o maior papel em property_memberships.
async function resolveRole(
  supabase: ReturnType<typeof createServerClient>,
  user: { id: string; app_metadata?: Record<string, unknown> },
): Promise<AppRole | null> {
  const fromApp = user.app_metadata?.role
  if (isAppRole(fromApp)) return fromApp
  try {
    const { data } = await supabase.from('property_memberships').select('role').eq('auth_user_id', user.id)
    let best: AppRole | null = null
    for (const row of (data ?? []) as Array<{ role: unknown }>) {
      if (isAppRole(row.role) && (best === null || ROLE_RANK[row.role] > ROLE_RANK[best])) best = row.role
    }
    return best
  } catch {
    return null
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Hard exit for anything that is clearly a static asset or API call.
  // The `matcher` config should already exclude these, but some Next.js 14
  // edge cases slip through, so this is belt-and-suspenders.
  if (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/api/') ||
    pathname === '/favicon.ico' ||
    /\.(svg|png|jpg|jpeg|gif|webp|ico|css|js|mjs|woff|woff2|ttf|map)$/.test(pathname)
  ) {
    return NextResponse.next()
  }

  // Initialize a mutable response we can attach refreshed cookies to.
  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        },
      },
    },
  )

  // IMPORTANT: this call refreshes expired tokens and writes fresh cookies.
  // Wrapped in try/catch because a stale/invalid refresh token throws an
  // AuthApiError that would otherwise spam the dev server logs — we just
  // treat it as "no user" and let the rules below run.
  let user: Awaited<ReturnType<typeof supabase.auth.getUser>>['data']['user'] = null
  try {
    const { data } = await supabase.auth.getUser()
    user = data.user
  } catch {
    user = null
  }

  const role = user ? await resolveRole(supabase, user) : null

  // Rule 0 — `/` is a redirect stub. Unauthenticated users always go to
  // `/login`; the demo picker lives at `/demo`. This keeps the homepage
  // production-facing in every environment without losing demo access.
  if (pathname === '/' && !user) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = ''
    return NextResponse.redirect(url)
  }

  // Rule 0b — rota antiga do pré-check-in. Um único fluxo vive em
  // /checkin/[token]; links já enviados (e-mail, WhatsApp) continuam valendo.
  if (pathname.startsWith('/book/checkin/')) {
    const token = pathname.slice('/book/checkin/'.length).split('/')[0]
    const url = request.nextUrl.clone()
    url.pathname = token ? `/checkin/${token}` : '/'
    return NextResponse.redirect(url, 308)
  }

  // Sessão com fator verificado mas ainda em AAL1 = senha ok, falta o código.
  let needsMfaStep = false
  if (user && hasVerifiedFactor(user as VerifiableUser)) {
    const session = (await supabase.auth.getSession()).data.session
    needsMfaStep = getAalFromJwt(session?.access_token) !== 'aal2'
  }

  // Rule 1 — authenticated users hitting landing/login/forgot/demo → bounce to their dashboard.
  // Exceção: /login com passo de MFA pendente (antes: loop /login ↔ /owner).
  if (
    user &&
    (pathname === '/' ||
      pathname === '/login' ||
      pathname === '/forgot-password' ||
      pathname === '/demo')
  ) {
    if (pathname === '/login' && needsMfaStep) return response
    const url = request.nextUrl.clone()
    url.pathname = (pathname === '/login' && safeNext(request.nextUrl.searchParams.get('next'))) || dashboardFor(role)
    url.search = ''
    return NextResponse.redirect(url)
  }

  // Rule 2 — public routes always pass through (after cookie refresh).
  // /book/* é a área pública de reservas (avail calendar).
  // /checkin/[token] é o pré-check-in que o hóspede acessa pelo email/whatsapp.
  // Sem auth, sem cookie — qualquer um pode abrir.
  if (PUBLIC_PATHS.includes(pathname)) return response
  if (pathname.startsWith('/book/')) return response
  if (pathname.startsWith('/checkin/')) return response

  // Rule 3 — role-scoped routes require a session
  const root = matchesRoleRoot(pathname)
  const isSettings = pathname === '/settings' || pathname.startsWith('/settings/')

  if ((root || isSettings) && !user) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('next', pathname + request.nextUrl.search)
    return NextResponse.redirect(url)
  }

  // Rule 4 — cross-role access blocked
  if (root && user && !canAccess(role, root)) {
    const url = request.nextUrl.clone()
    url.pathname = '/forbidden'
    url.search = ''
    return NextResponse.redirect(url)
  }

  // Rule 5 — MFA.
  //
  // (a) Tem fator verificado e a sessão está em AAL1 → /login?mfa=1 (passo
  //     do código TOTP ou de recuperação). Vale para qualquer papel: quem
  //     cadastrou o fator espera que ele proteja a conta.
  // (b) Não tem fator → comportamento graceful de antes, a menos que a
  //     política do hotel exija MFA para o papel e o prazo de adaptação
  //     tenha acabado: aí vai para /settings/security cadastrar.
  if ((root || isSettings) && user) {
    const nextTarget = pathname + request.nextUrl.search
    if (needsMfaStep) {
      const url = request.nextUrl.clone()
      url.pathname = '/login'
      url.search = ''
      url.searchParams.set('mfa', '1')
      url.searchParams.set('next', nextTarget)
      return NextResponse.redirect(url)
    }

    const onSecurityPage = pathname === '/settings/security' || pathname.startsWith('/settings/security/')
    if (!hasVerifiedFactor(user as VerifiableUser) && !onSecurityPage) {
      let mustEnroll = await readMfaCache(request.cookies.get(MFA_COOKIE)?.value, user.id)
      let freshCookie: string | null = null
      if (mustEnroll === null) {
        try {
          const { data } = await supabase.rpc('auth_mfa_status')
          const st = data as { ok?: boolean; required?: boolean; enforced?: boolean } | null
          mustEnroll = !!(st?.ok && st.required && st.enforced)
        } catch {
          mustEnroll = false // falha de rede não tranca ninguém fora
        }
        freshCookie = await writeMfaCache(user.id, mustEnroll)
      }
      const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: MFA_CACHE_SECONDS }
      if (mustEnroll) {
        const url = request.nextUrl.clone()
        url.pathname = '/settings/security'
        url.search = ''
        url.searchParams.set('mfa', 'required')
        url.searchParams.set('next', nextTarget)
        const redirect = NextResponse.redirect(url)
        response.cookies.getAll().forEach((c) => redirect.cookies.set(c))
        if (freshCookie) redirect.cookies.set(MFA_COOKIE, freshCookie, cookieOpts)
        return redirect
      }
      if (freshCookie) response.cookies.set(MFA_COOKIE, freshCookie, cookieOpts)
    }
  }

  return response
}

// Simple, known-working Next.js matcher. Per-request extension filtering
// happens inside the middleware body above (defense-in-depth).
export const config = {
  matcher: ['/((?!_next|api|favicon.ico).*)'],
}
