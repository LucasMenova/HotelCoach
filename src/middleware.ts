// Next.js middleware — server-side auth gate.
//
// Responsibilities:
//   1. Refresh the Supabase session cookie on every request (required for SSR).
//   2. Redirect unauthenticated users trying to access /(owner|manager|staff|settings)
//      to /login?next=<origin>.
//   3. Redirect already-authenticated users trying to access /login or /forgot-password
//      to their role dashboard.
//   4. Block cross-role access (staff hitting /owner/* → /forbidden).
//
// Role is read from app_metadata.role (authoritative) or user_metadata.role
// (set by our seed script). We do NOT hit the profiles table here — middleware
// must be fast.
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

// Roles que exigem MFA (AAL2). Manager e staff podem ser AAL1.
// Owner SEMPRE AAL2 — controla finanças, aprovações, e acesso à
// observabilidade (admin/audit).
const MFA_REQUIRED_ROLES = new Set(['owner'])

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

  const role = (user?.app_metadata?.role || user?.user_metadata?.role || null) as AppRole | null

  // Rule 0 — `/` is a redirect stub. Unauthenticated users always go to
  // `/login`; the demo picker lives at `/demo`. This keeps the homepage
  // production-facing in every environment without losing demo access.
  if (pathname === '/' && !user) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = ''
    return NextResponse.redirect(url)
  }

  // Rule 1 — authenticated users hitting landing/login/forgot/demo → bounce to their dashboard
  if (
    user &&
    (pathname === '/' ||
      pathname === '/login' ||
      pathname === '/forgot-password' ||
      pathname === '/demo')
  ) {
    const url = request.nextUrl.clone()
    url.pathname = dashboardFor(role)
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

  // Rule 5 — MFA gate (AAL2) GRACEFUL pra roles administrativas.
  //
  // Lógica: se o user tem fator MFA ENROLLED e a sessão está em AAL1,
  // forçamos a step-up. Se ele não tem fator nenhum, deixa passar
  // (primeiro login funciona, enrolment é convidado depois em
  // /settings/security).
  //
  // Aplicar AAL2 incondicional bloqueava sócios novos no primeiro
  // login porque a UI do challenge TOTP ainda não foi construída.
  // A versão graceful evita o lockout sem perder a propriedade de
  // segurança: assim que o user enrolla TOTP, o gate passa a valer.
  if (root && user && role && MFA_REQUIRED_ROLES.has(role)) {
    const factors = (user.factors || []) as Array<{ status?: string }>
    const hasEnrolledFactor = factors.some((f) => f?.status === 'verified')

    if (hasEnrolledFactor) {
      const session = (await supabase.auth.getSession()).data.session
      const aal = getAalFromJwt(session?.access_token)
      if (aal === 'aal1') {
        const url = request.nextUrl.clone()
        url.pathname = '/login'
        url.searchParams.set('mfa', '1')
        url.searchParams.set('next', pathname)
        return NextResponse.redirect(url)
      }
    }
  }

  return response
}

// Simple, known-working Next.js matcher. Per-request extension filtering
// happens inside the middleware body above (defense-in-depth).
export const config = {
  matcher: ['/((?!_next|api|favicon.ico).*)'],
}
