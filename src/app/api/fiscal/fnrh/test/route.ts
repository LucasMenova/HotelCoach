/**
 * POST /api/fiscal/fnrh/test { property_id } — testa usuário/senha da API
 * FNRH Digital e atualiza o status da conexão. Só owner/manager.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getUserSupabase, rpcErrorResponse, unauthenticated } from '@/lib/integrations/fiscal/auth.server'
import { testFnrhConnection } from '@/lib/integrations/fiscal/fnrh.server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  let body: { property_id?: string } = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  if (!body.property_id) return NextResponse.json({ ok: false, error: 'invalid_request' }, { status: 400 })
  const { client, user } = await getUserSupabase()
  if (!user) return unauthenticated()
  const { data: role, error } = await client.rpc('user_role_for', { p_property_id: body.property_id })
  if (error) return rpcErrorResponse(error)
  if (role !== 'owner' && role !== 'manager') {
    return NextResponse.json({ ok: false, error: 'forbidden', message: 'Só gerente ou proprietário.' }, { status: 403 })
  }
  try {
    const res = await testFnrhConnection(body.property_id)
    return NextResponse.json(res)
  } catch (err) {
    console.error('[fnrh] test failed', err)
    return NextResponse.json({ ok: false, message: 'Não foi possível testar agora.' }, { status: 502 })
  }
}
