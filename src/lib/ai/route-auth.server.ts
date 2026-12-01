/**
 * Guarda das rotas de IA: sessão válida + papel owner/manager na
 * propriedade. Devolve o cliente Supabase da sessão (RPCs rodam com a RLS
 * e a checagem de membership do próprio usuário).
 */
import 'server-only'
import { NextResponse } from 'next/server'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { createSupabaseServerClient } from '@/lib/supabase-server'

export type ManagerContext = {
  supabase: SupabaseClient
  user: User
  role: 'owner' | 'manager'
}

export async function requirePropertyManager(
  propertyId: unknown,
): Promise<{ ok: true; ctx: ManagerContext } | { ok: false; response: NextResponse }> {
  if (typeof propertyId !== 'string' || !propertyId || propertyId.length > 80) {
    return { ok: false, response: NextResponse.json({ error: 'propertyId inválido' }, { status: 400 }) }
  }
  const supabase = createSupabaseServerClient() as unknown as SupabaseClient
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return { ok: false, response: NextResponse.json({ error: 'Não autenticado' }, { status: 401 }) }
  }
  const { data: role, error } = await supabase.rpc('user_role_for', { p_property_id: propertyId })
  if (error || (role !== 'owner' && role !== 'manager')) {
    return { ok: false, response: NextResponse.json({ error: 'Sem acesso a este hotel' }, { status: 403 }) }
  }
  return { ok: true, ctx: { supabase, user, role } }
}
