/**
 * POST /api/channels/sync
 *
 * Botão "Sincronizar" e push imediato do kill switch. Executa de verdade no
 * channel manager (adapter) e devolve o resultado real — nada de sync
 * simulado.
 *
 * Body: { connection_id?: string, property_id?: string, kind?: 'ari' | 'reconcile' | 'full' }
 *   connection_id  conexão (OTA ou channel manager); OTA usa o channel manager da propriedade
 *   property_id    processa a fila da propriedade (ex.: depois do kill switch)
 *
 * 409 not_configured quando não há channel manager conectado.
 */
import { NextRequest, NextResponse } from 'next/server'
import { connectionProperty, requirePropertyRole } from '@/lib/integrations/channels/session.server'
import { syncNow } from '@/lib/integrations/channels/sync.server'

export const dynamic = 'force-dynamic'

type Body = { connection_id?: string; property_id?: string; kind?: 'ari' | 'reconcile' | 'full' }

export async function POST(request: NextRequest) {
  let body: Body = {}
  try { body = await request.json() } catch { /* corpo vazio */ }
  const kind = body.kind === 'reconcile' || body.kind === 'full' ? body.kind : 'ari'

  let propertyId = body.property_id ?? null
  if (body.connection_id) {
    const c = await connectionProperty(body.connection_id)
    if (!c) return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 })
    propertyId = c.propertyId
  }
  if (!propertyId) return NextResponse.json({ ok: false, error: 'missing_target' }, { status: 400 })

  const gate = await requirePropertyRole(propertyId, ['owner', 'manager', 'staff'])
  if ('response' in gate) return gate.response

  const { manager, outcomes } = await syncNow(
    body.connection_id ? { connectionId: body.connection_id } : { propertyId },
    kind,
  )
  if (!manager) {
    return NextResponse.json({
      ok: false, error: 'not_configured',
      message: 'Sem channel manager configurado. Conecte o Channex ou o MyAllocator para sincronizar com as OTAs.',
    }, { status: 409 })
  }
  if (manager.status !== 'connected') {
    return NextResponse.json({
      ok: false, error: 'not_connected', status: manager.status, vendor: manager.vendor,
      message: `O channel manager (${manager.vendor}) está ${manager.status}. Configure as credenciais e teste a conexão.`,
      outcomes,
    }, { status: 409 })
  }
  const failed = outcomes.find((o) => !o.ok)
  return NextResponse.json({
    ok: !failed,
    vendor: manager.vendor,
    outcomes,
    error: failed?.error,
  }, { status: failed ? 502 : 200 })
}
