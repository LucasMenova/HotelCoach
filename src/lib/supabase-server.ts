// Server-side Supabase client for Route Handlers and Server Components.
// Reads/writes the session via the Next.js cookies() API so middleware and
// server routes share the same source of truth as the browser.
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'

export function createSupabaseServerClient() {
  const cookieStore = cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options)
            })
          } catch {
            // Setting cookies can throw in Server Components (they're read-only
            // in that context). Safe to ignore — middleware refreshes the
            // session on the next request anyway.
          }
        },
      },
    },
  )
}
