// Admin app middleware — much stricter than the main app.
//
// Responsibilities:
//   1. Refresh the Supabase session cookie every request.
//   2. Gate everything behind `admin_access = true` in app_metadata.
//      Non-admins (even valid users) land at /forbidden.
//   3. Let /login, /auth/callback, /forbidden through unauthenticated.
//
// app_metadata.admin_access is set by migration 011 and the signup trigger,
// so middleware doesn't have to hit `profiles` on every request.

import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'

const PUBLIC_PATHS = ['/login', '/auth/callback', '/forbidden']

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Short-circuit static / API asset requests. The matcher below already
  // filters most of these; belt-and-suspenders for edge cases.
  if (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/api/') ||
    pathname === '/favicon.ico' ||
    /\.(svg|png|jpg|jpeg|gif|webp|ico|css|js|mjs|woff|woff2|ttf|map)$/.test(pathname)
  ) {
    return NextResponse.next()
  }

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
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          )
        },
      },
    },
  )

  let user: Awaited<ReturnType<typeof supabase.auth.getUser>>['data']['user'] = null
  try {
    const { data } = await supabase.auth.getUser()
    user = data.user
  } catch {
    user = null
  }

  const isAdmin = Boolean(user?.app_metadata?.admin_access === true)

  // Public paths pass through (after cookie refresh)
  if (PUBLIC_PATHS.includes(pathname)) {
    // Already-authenticated admins visiting /login → bounce to home
    if (pathname === '/login' && user && isAdmin) {
      const url = request.nextUrl.clone()
      url.pathname = '/'
      url.search = ''
      return NextResponse.redirect(url)
    }
    return response
  }

  // Must be signed in
  if (!user) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('next', pathname + request.nextUrl.search)
    return NextResponse.redirect(url)
  }

  // Must be admin
  if (!isAdmin) {
    const url = request.nextUrl.clone()
    url.pathname = '/forbidden'
    url.search = ''
    return NextResponse.redirect(url)
  }

  return response
}

export const config = {
  matcher: ['/((?!_next|api|favicon.ico).*)'],
}
