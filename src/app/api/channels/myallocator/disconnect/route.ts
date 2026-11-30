/**
 * POST /api/channels/myallocator/disconnect
 *
 * Desconecta channel_connection. Não deleta reservas já recebidas.
 * Body: { connection_id }
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { requirePropertyRole } from '@/lib/integrations/channels/session.server'

type Body = { connection_id?: string }

export async function POST(request: NextRequest) {
  let body: Body = {}
  try { body = await request.json() } catch {}
  if (!body.connection_id) {
    return NextResponse.json({ ok: false, error: 'missing_connection_id' }, { status: 400 })
  }


  const svc = getServiceClient()
  const { data: conn } = await svc
    .from('channel_connections')
    .select('id, property_id')
    .eq('id', body.connection_id)
    .maybeSingle()
  if (!conn) return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 })

  const gate = await requirePropertyRole(conn.property_id, ['owner', 'manager'])
  if ('response' in gate) return gate.response

  await svc
    .from('channel_connections')
    .update({ status: 'disconnected', updated_at: new Date().toISOString() })
    .eq('id', body.connection_id)

  return NextResponse.json({ ok: true })
}
