// Browser-side Supabase client. Uses @supabase/ssr so the session is stored
// in cookies (and kept in sync with localStorage). Cookies are what the
// Next.js middleware reads to gate routes server-side.
import { createBrowserClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!

export const supabase = createBrowserClient(supabaseUrl, supabasePublishableKey)

// Service-role client — only callable from server code (Next API routes,
// scripts). Reads SUPABASE_SECRET_KEY at call time so it never leaks into
// the client bundle.
export function getServiceClient() {
  // SUPABASE_SERVICE_ROLE_KEY é o nome clássico do painel Supabase/Vercel;
  // aceitamos ambos para não quebrar deploys que usam um ou outro.
  const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secretKey) throw new Error('SUPABASE_SECRET_KEY not configured')
  return createClient(supabaseUrl, secretKey)
}
