/**
 * Cliente Supabase do Domus Short Stay (stack independente — próprio projeto
 * Supabase, próprias env vars).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

/** Cliente do browser (RLS aplicada via JWT do usuário logado). */
export const supabase: SupabaseClient = createClient(
  url ?? 'http://localhost:54321',
  anonKey ?? 'public-anon-key',
  { auth: { persistSession: true, autoRefreshToken: true } },
)

/**
 * Cliente de serviço (server-only) — bypassa RLS. Usado por edge/cron
 * (ex.: polling do StaysAdapter no SS-8). Lê o secret em call-time pra nunca
 * vazar no bundle do client.
 */
export function getServiceClient(): SupabaseClient {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) throw new Error('SUPABASE_SERVICE_ROLE_KEY not configured')
  return createClient(url ?? 'http://localhost:54321', secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
