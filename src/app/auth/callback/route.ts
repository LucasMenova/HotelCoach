// OAuth / Recovery callback handler.
//
// Supabase sends the user here after email-link flows (reset password, email
// confirmation, magic link, OAuth). We exchange the `code` query param for a
// session cookie, then redirect to `next` (or a safe default).
import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  const nextRaw = searchParams.get('next')
  const next = nextRaw && nextRaw.startsWith('/') ? nextRaw : '/'

  if (!code) {
    // No code? Send the user to login — nothing we can do here.
    return NextResponse.redirect(`${origin}/login?error=missing_code`)
  }

  // Use a mutable response so the session cookie gets attached.
  let response = NextResponse.redirect(`${origin}${next}`)

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options)
          })
        },
      },
    },
  )

  const { error } = await supabase.auth.exchangeCodeForSession(code)

  if (error) {
    console.error('[auth/callback] exchangeCodeForSession:', error.message)
    return NextResponse.redirect(`${origin}/login?error=callback_failed`)
  }

  return response
}
