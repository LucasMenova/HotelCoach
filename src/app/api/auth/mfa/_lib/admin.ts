/**
 * Helpers das rotas de MFA: sessão do usuário (cookies do Supabase) e
 * remoção de fatores com o service role. Pasta `_lib` é privada no App
 * Router (não vira rota).
 */
import 'server-only'
import { NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'

export function mfaSessionClient() {
  const cookieStore = cookies()
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
  })
}

export function jsonError(error: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, error, ...extra }, { status })
}

/** Remove todos os fatores MFA do usuário (service role). */
export async function deleteAllFactors(userId: string): Promise<{ ok: true; removed: number } | { ok: false; error: string }> {
  let svc: ReturnType<typeof getServiceClient>
  try {
    svc = getServiceClient()
  } catch {
    return { ok: false, error: 'service_unavailable' }
  }
  const { data, error } = await svc.auth.admin.mfa.listFactors({ userId })
  if (error) return { ok: false, error: 'list_failed' }
  let removed = 0
  for (const factor of data?.factors ?? []) {
    const { error: delErr } = await svc.auth.admin.mfa.deleteFactor({ id: factor.id, userId })
    if (delErr) return { ok: false, error: 'delete_failed' }
    removed += 1
  }
  return { ok: true, removed }
}
