/**
 * POST /api/channels/channex/connect
 *
 * Liga a conexão Channex do hotel ao ID da propriedade no Channex e testa a
 * credencial (API key em Integrações › Channel manager, ou CHANNEX_API_KEY
 * da plataforma). Status vira connected ou error com a mensagem real.
 *
 * Body: { connection_id, channex_property_id }
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { connectionProperty, requirePropertyRole } from '@/lib/integrations/channels/session.server'
import { channexAdapter } from '@/lib/integrations/channels/channex'
import { loadConnection, logSync } from '@/lib/integrations/channels'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: NextRequest) {
  let body: { connection_id?: string; channex_property_id?: string } = {}
  try { body = await request.json() } catch { /* corpo vazio */ }
  const pid = (body.channex_property_id ?? '').trim()
  if (!body.connection_id || !UUID.test(pid)) {
    return NextResponse.json({ ok: false, error: 'invalid_input', message: 'Informe o ID (UUID) da propriedade no Channex.' }, { status: 400 })
  }
  const c = await connectionProperty(body.connection_id)
  if (!c || c.vendor !== 'channex') return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 })
  const gate = await requirePropertyRole(c.propertyId, ['owner', 'manager'])
  if ('response' in gate) return gate.response

  const svc = getServiceClient()
  const { data: dup } = await svc
    .from('channel_connections')
    .select('id')
    .eq('vendor', 'channex')
    .neq('id', body.connection_id)
    .filter('credentials->>ota_property_id', 'eq', pid)
    .limit(1)
  if (dup && dup.length > 0) {
    return NextResponse.json({ ok: false, error: 'already_linked', message: 'Esta propriedade do Channex já está ligada a outro hotel.' }, { status: 409 })
  }

  await svc.from('channel_connections')
    .update({ credentials: { ota_property_id: pid }, updated_at: new Date().toISOString() })
    .eq('id', body.connection_id)

  const conn = await loadConnection(body.connection_id)
  if (!conn) return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 })
  const missing = channexAdapter.missingConfig(conn)
  const started = Date.now()
  const test = missing ? { ok: false as const, error: missing } : await channexAdapter.testConnection(conn)

  await svc.from('channel_connections').update({
    status: test.ok ? 'connected' : missing ? 'pending' : 'error',
    last_error: test.ok ? null : test.error,
    last_error_at: test.ok ? null : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('id', conn.id)
  await logSync(conn.id, {
    direction: 'auth', kind: 'connect', status: test.ok ? 'ok' : 'error',
    request: { mode: conn.mode }, response: test.ok ? { detail: test.detail ?? null } : null,
    durationMs: Date.now() - started, error: test.ok ? null : test.error,
  })

  if (!test.ok) return NextResponse.json({ ok: false, error: missing ? 'not_configured' : 'test_failed', message: test.error }, { status: missing ? 409 : 502 })
  return NextResponse.json({ ok: true, detail: test.detail, mode: conn.mode })
}
