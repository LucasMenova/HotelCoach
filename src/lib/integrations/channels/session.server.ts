/**
 * Sessão e papel nas rotas de canais (cookies do Supabase + membership).
 */
import 'server-only'
import { NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'

export function sessionClient() {
  const cookieStore = cookies()
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
  })
}

export type ChannelRole = 'owner' | 'manager' | 'staff'

/** Usuário autenticado com um dos papéis na propriedade. */
export async function requirePropertyRole(
  propertyId: string,
  roles: ChannelRole[],
): Promise<{ userId: string; role: ChannelRole } | { response: NextResponse }> {
  const auth = sessionClient()
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return { response: NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 }) }
  const svc = getServiceClient()
  const { data } = await svc
    .from('property_memberships')
    .select('role')
    .eq('auth_user_id', user.id)
    .eq('property_id', propertyId)
    .maybeSingle()
  const role = data?.role as ChannelRole | undefined
  if (!role || !roles.includes(role)) {
    return { response: NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 }) }
  }
  return { userId: user.id, role }
}

/** Propriedade dona de uma conexão (null se não existir). */
export async function connectionProperty(connectionId: string): Promise<{ propertyId: string; vendor: string } | null> {
  const svc = getServiceClient()
  const { data } = await svc.from('channel_connections').select('property_id, vendor').eq('id', connectionId).maybeSingle()
  return data ? { propertyId: data.property_id as string, vendor: data.vendor as string } : null
}
