/**
 * POST /api/fiscal/fnrh/sync { reservation_id, action: 'register'|'checkin'|'checkout' }
 *
 * Envia as fichas prontas da reserva à API FNRH Digital (MTur/Serpro) com as
 * credenciais do hotel. Sem credenciais, registra em modo demonstração.
 * Permissão: o usuário precisa ser membro da propriedade da reserva
 * (fnrh_reservation_get com a sessão dele).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getUserSupabase, rpcErrorResponse, unauthenticated } from '@/lib/integrations/fiscal/auth.server'
import { syncFnrhReservation, type FnrhAction } from '@/lib/integrations/fiscal/fnrh.server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const ACTIONS: FnrhAction[] = ['register', 'checkin', 'checkout']

export async function POST(request: NextRequest) {
  let body: { reservation_id?: string; action?: FnrhAction } = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  const action = body.action ?? 'register'
  if (!body.reservation_id || !ACTIONS.includes(action)) {
    return NextResponse.json({ ok: false, error: 'invalid_request' }, { status: 400 })
  }
  const { client, user } = await getUserSupabase()
  if (!user) return unauthenticated()
  const access = await client.rpc('fnrh_reservation_get', { p_reservation_id: body.reservation_id })
  if (access.error) return rpcErrorResponse(access.error)
  if (!access.data?.ok) return NextResponse.json({ ok: false, error: 'reservation_not_found' }, { status: 404 })

  try {
    const out = await syncFnrhReservation(body.reservation_id, action)
    return NextResponse.json(out, { status: out.ok ? 200 : 422 })
  } catch (err) {
    console.error('[fnrh] sync failed', err)
    return NextResponse.json({ ok: false, message: 'Não foi possível enviar à FNRH agora. Tente de novo em um momento.' }, { status: 502 })
  }
}
