/**
 * Sessão do usuário nas rotas de pagamento (cookies do Supabase) e guarda
 * de ações via RPC payment_guard (papel + estado da cobrança).
 * Pasta `_lib` é privada no App Router (não vira rota).
 */
import 'server-only'
import { NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

export function sessionClient() {
  const cookieStore = cookies()
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
  })
}

export type SessionClient = ReturnType<typeof sessionClient>

export async function requireUser(): Promise<{ auth: SessionClient } | { response: NextResponse }> {
  const auth = sessionClient()
  const {
    data: { user },
  } = await auth.auth.getUser()
  if (!user) return { response: NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 }) }
  return { auth }
}

export type GuardResult = {
  ok: true
  role: string
  actor_id: string | null
  payment_id: string
  property_id: string
  status: string
  provider: string | null
  simulated: boolean
  amount: number
}

const GUARD_HTTP: Record<string, number> = { not_found: 404, forbidden: 403, invalid_state: 409 }
const GUARD_MSG: Record<string, string> = {
  not_found: 'Cobrança não encontrada.',
  forbidden: 'Apenas gerente ou proprietário pode fazer isso.',
  invalid_state: 'A cobrança não está num estado que permita esta ação.',
}

export async function guard(
  auth: SessionClient,
  paymentId: string,
  action: 'view' | 'refresh' | 'refund' | 'capture' | 'cancel',
): Promise<GuardResult | { response: NextResponse }> {
  const { data, error } = await auth.rpc('payment_guard', { p_payment_id: paymentId, p_action: action })
  const g = data as (GuardResult & { error?: string; ok: boolean }) | null
  if (error || !g?.ok) {
    const code = g?.error ?? 'not_found'
    return {
      response: NextResponse.json(
        { ok: false, error: GUARD_MSG[code] ?? 'Não foi possível concluir.', code },
        { status: GUARD_HTTP[code] ?? 400 },
      ),
    }
  }
  return g
}

export async function readJson<T extends object>(req: Request): Promise<Partial<T>> {
  try {
    const b: unknown = await req.json()
    return b && typeof b === 'object' ? (b as Partial<T>) : {}
  } catch {
    return {}
  }
}
