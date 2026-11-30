/**
 * Registro de adapters de channel manager + carga de conexões (servidor).
 *
 * Para adicionar um provedor: implemente ChannelManagerAdapter em
 * ./<provedor>.ts, registre aqui, inclua o vendor no CHECK de
 * channel_connections e em _channel_is_manager (SQL) e crie a rota
 * /api/channels/<provedor>/webhook usando handleChannelWebhook.
 */
import 'server-only'
import { getServiceClient } from '@/lib/supabase'
import { getPropertyIntegration } from '@/lib/integrations/credentials.server'
import { myAllocatorAdapter } from './myallocator'
import { channexAdapter } from './channex'
import { isChannelManager, type ChannelConnection, type ChannelManagerAdapter, type ChannelManagerId } from './types'

export * from './types'

const ADAPTERS: Record<ChannelManagerId, ChannelManagerAdapter> = {
  myallocator: myAllocatorAdapter,
  channex: channexAdapter,
}

export function getChannelAdapter(vendor: string): ChannelManagerAdapter | null {
  return isChannelManager(vendor) ? ADAPTERS[vendor] : null
}

type ConnectionRow = {
  id: string
  property_id: string
  vendor: string
  status: ChannelConnection['status']
  credentials: Record<string, unknown> | null
}

async function hydrate(row: ConnectionRow): Promise<ChannelConnection | null> {
  if (!isChannelManager(row.vendor)) return null
  const creds = (row.credentials ?? {}) as Record<string, unknown>
  const otaFromConn = typeof creds.ota_property_id === 'string' ? creds.ota_property_id : null

  if (row.vendor === 'channex') {
    const integ = await getPropertyIntegration(row.property_id, 'channel_manager')
    const usable = integ && integ.provider === 'channex'
    const config = usable ? integ.config : {}
    return {
      id: row.id,
      propertyId: row.property_id,
      vendor: 'channex',
      status: row.status,
      otaPropertyId: otaFromConn ?? (typeof config.property_id === 'string' ? config.property_id : null),
      mode: usable ? integ.mode : 'sandbox',
      secrets: usable ? integ.secrets : {},
      config,
    }
  }

  // MyAllocator: PIN do hotel fica na própria conexão (coluna sem leitura
  // para clientes desde a 115).
  const secrets: Record<string, string> = {}
  if (typeof creds.pin === 'string') secrets.pin = creds.pin
  return {
    id: row.id,
    propertyId: row.property_id,
    vendor: 'myallocator',
    status: row.status,
    otaPropertyId: otaFromConn,
    mode: (process.env.MYALLOCATOR_BASE_URL ?? '').includes('sandbox') ? 'sandbox' : 'live',
    secrets,
    config: {},
  }
}

export async function loadConnection(connectionId: string): Promise<ChannelConnection | null> {
  const svc = getServiceClient()
  const { data } = await svc
    .from('channel_connections')
    .select('id, property_id, vendor, status, credentials')
    .eq('id', connectionId)
    .maybeSingle()
  return data ? hydrate(data as ConnectionRow) : null
}

/** Conexão de channel manager da propriedade (a conectada primeiro). */
export async function loadManagerForProperty(propertyId: string): Promise<ChannelConnection | null> {
  const svc = getServiceClient()
  const { data } = await svc
    .from('channel_connections')
    .select('id, property_id, vendor, status, credentials, updated_at')
    .eq('property_id', propertyId)
    .in('vendor', ['myallocator', 'channex'])
    .order('updated_at', { ascending: false })
  const rows = (data ?? []) as (ConnectionRow & { updated_at: string })[]
  const row = rows.find((r) => r.status === 'connected') ?? rows[0]
  return row ? hydrate(row) : null
}

/** Resolve a conexão pelo ID da propriedade no channel manager (webhooks). */
export async function findConnectionByOtaProperty(vendor: ChannelManagerId, otaPropertyId: string): Promise<ChannelConnection | null> {
  const svc = getServiceClient()
  const { data } = await svc
    .from('channel_connections')
    .select('id, property_id, vendor, status, credentials')
    .eq('vendor', vendor)
    .filter('credentials->>ota_property_id', 'eq', otaPropertyId)
    .limit(2)
  const rows = (data ?? []) as ConnectionRow[]
  if (rows.length === 1) return hydrate(rows[0])
  if (rows.length > 1) return null // ambíguo: nunca entregar reserva ao hotel errado

  if (vendor === 'channex') {
    // Fallback: property_id do Channex guardado só em Integrações.
    const { data: integ } = await svc
      .from('property_integrations')
      .select('property_id')
      .eq('kind', 'channel_manager')
      .eq('provider', 'channex')
      .filter('config->>property_id', 'eq', otaPropertyId)
      .limit(2)
    const props = (integ ?? []) as { property_id: string }[]
    if (props.length !== 1) return null
    const { data: conn } = await svc
      .from('channel_connections')
      .select('id, property_id, vendor, status, credentials')
      .eq('property_id', props[0].property_id)
      .eq('vendor', 'channex')
      .maybeSingle()
    return conn ? hydrate(conn as ConnectionRow) : null
  }
  return null
}

export async function listManagerConnections(filter?: { vendor?: ChannelManagerId; propertyId?: string }): Promise<ChannelConnection[]> {
  const svc = getServiceClient()
  let q = svc
    .from('channel_connections')
    .select('id, property_id, vendor, status, credentials')
    .eq('status', 'connected')
    .in('vendor', filter?.vendor ? [filter.vendor] : ['myallocator', 'channex'])
  if (filter?.propertyId) q = q.eq('property_id', filter.propertyId)
  const { data } = await q
  const out: ChannelConnection[] = []
  for (const row of (data ?? []) as ConnectionRow[]) {
    const c = await hydrate(row)
    if (c) out.push(c)
  }
  return out
}

/** Registro em channel_sync_log (service role). Nunca grava PII. */
export async function logSync(
  connectionId: string,
  entry: {
    direction: 'push' | 'pull' | 'auth'
    kind: string
    status: 'ok' | 'error' | 'partial'
    request?: Record<string, unknown> | null
    response?: Record<string, unknown> | null
    durationMs?: number
    error?: string | null
  },
) {
  const svc = getServiceClient()
  await svc.rpc('channel_log_sync', {
    p_connection_id: connectionId,
    p_direction: entry.direction,
    p_kind: entry.kind,
    p_status: entry.status,
    p_request_summary: entry.request ?? null,
    p_response_summary: entry.response ?? null,
    p_duration_ms: entry.durationMs ?? null,
    p_error_message: entry.error ?? null,
  })
}
