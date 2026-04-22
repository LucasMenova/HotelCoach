// Browser-side Supabase client. Used from 'use client' components only.
// Reads from NEXT_PUBLIC_* vars so it's safe to ship to the bundle.
//
// Never instantiate the service-role client here — that key is server-only.
import { createBrowserClient } from '@supabase/ssr'

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  )
}
