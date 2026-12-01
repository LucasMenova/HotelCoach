/**
 * Sincronização com o Omie (owner/manager).
 *
 * GET  /api/integrations/omie/sync?propertyId=…   → status da fila (omie_sync_status)
 * POST /api/integrations/omie/sync
 *      { propertyId, action: 'enqueue' | 'process' | 'run' | 'categories' | 'retry',
 *        dryRun?: boolean, from?: 'AAAA-MM-DD', to?: 'AAAA-MM-DD', ids?: string[] }
 *
 *   enqueue     monta a fila (folios fechados, city ledger, recebimentos)
 *   process     envia a fila ao Omie (ou simula, em dry-run)
 *   run         enqueue + process
 *   categories  baixa as categorias do Omie para o de-para
 *   retry       recoloca itens com erro/esgotados na fila
 *
 * Dry-run é o padrão: vale accounting_settings.omie_dry_run (true por padrão)
 * e é forçado quando o hotel não tem credenciais do Omie.
 * A permissão é checada pelas RPCs chamadas com a sessão do usuário; o envio
 * usa o service role (src/lib/integrations/accounting/omie.ts).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getUserSupabase, rpcErrorResponse, unauthenticated } from '@/lib/integrations/fiscal/auth.server'
import { processOmieQueue, pullOmieCategories } from '@/lib/integrations/accounting/omie'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

type Status = {
  ok: boolean
  integration: { provider: string; status: string; has_credentials: boolean } | null
  settings: { omie_dry_run?: boolean } | null
}

async function status(propertyId: string) {
  const { client, user } = await getUserSupabase()
  if (!user) return { res: unauthenticated() }
  const { data, error } = await client.rpc('omie_sync_status', { p_property_id: propertyId })
  if (error) return { res: rpcErrorResponse(error) }
  return { client, data: data as Status }
}

export async function GET(req: NextRequest) {
  const propertyId = req.nextUrl.searchParams.get('propertyId') ?? ''
  if (!propertyId) return NextResponse.json({ ok: false, error: 'invalid_request' }, { status: 400 })
  const s = await status(propertyId)
  if ('res' in s) return s.res
  return NextResponse.json(s.data)
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {}
  try {
    body = await req.json()
  } catch {
    /* corpo inválido */
  }
  const propertyId = typeof body.propertyId === 'string' ? body.propertyId : ''
  const action = String(body.action ?? '')
  if (!propertyId || !['enqueue', 'process', 'run', 'categories', 'retry'].includes(action)) {
    return NextResponse.json({ ok: false, error: 'invalid_request' }, { status: 400 })
  }
  const s = await status(propertyId)
  if ('res' in s) return s.res
  const { client, data: st } = s

  const hasCred = !!st.integration && st.integration.provider === 'omie' && st.integration.has_credentials
  const dryRun = !hasCred || body.dryRun === true || (body.dryRun !== false && st.settings?.omie_dry_run !== false)

  try {
    if (action === 'categories') {
      if (!hasCred) return NextResponse.json({ ok: false, message: 'Conecte o Omie em Integrações para baixar as categorias.' }, { status: 409 })
      return NextResponse.json(await pullOmieCategories(propertyId))
    }
    if (action === 'retry') {
      const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, 500) : null
      const { data, error } = await client.rpc('omie_sync_retry', { p_property_id: propertyId, p_ids: ids })
      if (error) return rpcErrorResponse(error)
      return NextResponse.json(data)
    }

    let enqueued: unknown = null
    if (action === 'enqueue' || action === 'run') {
      const from = typeof body.from === 'string' && DATE.test(body.from) ? body.from : null
      const to = typeof body.to === 'string' && DATE.test(body.to) ? body.to : null
      const { data, error } = await client.rpc('omie_sync_enqueue', { p_property_id: propertyId, p_from: from, p_to: to })
      if (error) return rpcErrorResponse(error)
      if (!data?.ok) return NextResponse.json(data, { status: 400 })
      enqueued = data
      if (action === 'enqueue') return NextResponse.json({ ok: true, enqueued })
    }

    const out = await processOmieQueue(propertyId, { dryRun, limit: typeof body.limit === 'number' ? body.limit : 60 })
    return NextResponse.json({ ...out, enqueued, credentials: hasCred })
  } catch (err) {
    console.error('[omie] sync failed', err)
    return NextResponse.json({ ok: false, message: 'Não foi possível sincronizar agora. Tente de novo em um momento.' }, { status: 502 })
  }
}
