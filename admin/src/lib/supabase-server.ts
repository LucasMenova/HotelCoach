// Server-side Supabase clients — two flavors:
//
//   1. createServerClient(): respects the logged-in admin's session via
//      cookies. Use for reads that should still honor RLS (rare in admin,
//      but useful when we want to prove the session is valid).
//
//   2. createServiceClient(): uses SUPABASE_SECRET_KEY (service role) and
//      bypasses RLS entirely. Use for every admin mutation and cross-
//      property aggregate read. NEVER ship this client's instance to
//      the browser, and always verify the caller is an admin before
//      using it.
import { createServerClient as createSsrServerClient } from '@supabase/ssr'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'

export function createServerClient() {
  const cookieStore = cookies()
  return createSsrServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            )
          } catch {
            // Route handlers outside of Server Actions can't mutate
            // cookies — ignore silently, middleware refreshes them anyway.
          }
        },
      },
    },
  )
}

export function createServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const secret = process.env.SUPABASE_SECRET_KEY
  if (!secret) {
    throw new Error('SUPABASE_SECRET_KEY is required for admin service client')
  }
  return createSupabaseClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
