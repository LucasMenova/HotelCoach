/**
 * Contrato dos adapters de channel manager (MyAllocator, Channex…).
 *
 * O Mobius não fala direto com Booking/Expedia/Airbnb: a distribuição passa
 * por um channel manager certificado. Cada provedor implementa este
 * contrato; o resto do sistema (cron de ARI, reconciliação, webhooks, botão
 * "Sincronizar") só conhece a interface.
 *
 * Arquivo sem segredos e sem dependência de servidor: pode ser importado
 * pela UI para tipos.
 */

export type ChannelManagerId = 'myallocator' | 'channex'

export const CHANNEL_MANAGER_IDS: ChannelManagerId[] = ['myallocator', 'channex']

export function isChannelManager(vendor: string | null | undefined): vendor is ChannelManagerId {
  return vendor === 'myallocator' || vendor === 'channex'
}

/** Conexão carregada no servidor (channel_connections + credenciais). */
export type ChannelConnection = {
  id: string
  propertyId: string
  vendor: ChannelManagerId
  status: 'pending' | 'connected' | 'paused' | 'error' | 'disconnected'
  /** ID da propriedade no channel manager (não secreto). */
  otaPropertyId: string | null
  mode: 'sandbox' | 'live'
  /** Segredos por hotel (property_integrations ou channel_connections). */
  secrets: Record<string, string>
  config: Record<string, unknown>
}

/** Uma linha de ARI por mapeamento × noite (vem de channel_ari_snapshot). */
export type AriRow = {
  mapping_id: string
  domus_room_type_id: string
  external_room_type_id: string
  external_rate_plan_id: string | null
  date: string
  availability: number
  rate: number | null
  stop_sell: boolean
  closed_to_arrival: boolean
  closed_to_departure: boolean
  min_stay: number
  max_stay: number | null
  kill_switch: boolean
}

export type AriPushResult = {
  ok: boolean
  accepted: number
  rejected: number
  warnings?: string[]
  error?: string
}

export type ExternalRoomType = {
  id: string
  name: string
  capacity?: number
  ratePlans: { id: string; name: string }[]
}

/** Booking normalizado entregue a channel_ingest_booking. */
export type NormalizedBooking = {
  cm_booking_id: string
  revision_id?: string | null
  status: 'new' | 'modified' | 'cancelled'
  ota_name?: string | null
  ota_code?: string | null
  check_in?: string
  check_out?: string
  total?: number | null
  currency?: string | null
  notes?: string | null
  guest?: { name?: string | null; email?: string | null; phone?: string | null }
  rooms?: {
    external_room_type_id?: string | null
    external_rate_plan_id?: string | null
    adults?: number
    children?: number
    total?: number | null
    nightly?: { date: string; price: number }[]
  }[]
}

export type FetchBookingsResult = {
  ok: boolean
  bookings: NormalizedBooking[]
  error?: string
}

export type HealthResult = { ok: true; detail?: string } | { ok: false; error: string }

/** Resultado da leitura de um webhook do provedor. */
export type WebhookParse =
  | { ok: true; otaPropertyId: string | null; bookings: NormalizedBooking[]; pull: boolean }
  | { ok: false; status: number; error: string }

export interface ChannelManagerAdapter {
  id: ChannelManagerId
  name: string
  /** Falta algo para operar (credencial, property id)? Mensagem para a equipe. */
  missingConfig(conn: ChannelConnection): string | null
  testConnection(conn: ChannelConnection): Promise<HealthResult>
  listRoomTypes(conn: ChannelConnection): Promise<{ ok: boolean; roomTypes?: ExternalRoomType[]; error?: string }>
  pushAri(conn: ChannelConnection, rows: AriRow[]): Promise<AriPushResult>
  /** Reconciliação: reservas pendentes/recentes no provedor. */
  fetchBookings(conn: ChannelConnection, opts?: { sinceIso?: string }): Promise<FetchBookingsResult>
  /** Confirma ao provedor que a revisão foi gravada (Channex exige). */
  ackBooking?(conn: ChannelConnection, revisionId: string): Promise<boolean>
  /**
   * Valida a assinatura/autenticidade e normaliza o corpo do webhook.
   * `pull = true` indica que o corpo só avisa e o booking deve ser buscado.
   */
  parseWebhook(input: { rawBody: string; headers: Headers }): Promise<WebhookParse>
  /** Verifica a credencial do webhook depois que a conexão é conhecida. */
  verifyWebhook?(conn: ChannelConnection, input: { rawBody: string; headers: Headers }): boolean
}
