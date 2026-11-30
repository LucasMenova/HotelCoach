/**
 * Sessão do usuário nas rotas fiscais (cookies do Supabase). As RPCs
 * chamadas com este cliente checam o papel do usuário na propriedade.
 */
import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

export async function getUserSupabase() {
  const cookieStore = cookies()
  const client = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const {
    data: { user },
  } = await client.auth.getUser()
  return { client, user }
}

/** Converte erro de RPC em resposta HTTP (42501 → 403). */
export function rpcErrorResponse(error: { code?: string; message?: string } | null) {
  if (error?.code === '42501' || /forbidden/i.test(error?.message ?? '')) {
    return NextResponse.json({ ok: false, error: 'forbidden', message: 'Sem permissão para esta propriedade.' }, { status: 403 })
  }
  return NextResponse.json({ ok: false, error: 'rpc_error', message: 'Não foi possível concluir. Tente de novo em um momento.' }, { status: 400 })
}

export function unauthenticated() {
  return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })
}
