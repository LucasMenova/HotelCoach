// Formatos devolvidos pelas RPCs da migration 111 (painel /manager/developers).

export type Overview = {
  keys_active: number
  keys_live: number
  keys_test: number
  requests_24h: number
  errors_24h: number
  last_request_at: string | null
  endpoints_active: number
  endpoints_total: number
  deliveries_24h: number
  succeeded_24h: number
  failed_24h: number
  queue: number
}

export type ApiKeyRow = {
  id: string
  name: string
  environment: 'test' | 'live'
  prefix: string
  last4: string
  scopes: string[]
  rate_limit_per_minute: number
  request_count: number
  last_used_at: string | null
  last_used_ip: string | null
  expires_at: string | null
  revoked_at: string | null
  revoked_reason: string | null
  created_at: string
  created_by_name: string | null
  requests_24h: number
  errors_24h: number
}

export type RequestRow = {
  id: string
  api_key_id: string | null
  key_name: string | null
  key_prefix: string | null
  method: string
  path: string
  status: number
  duration_ms: number | null
  error_code: string | null
  ip: string | null
  idempotency_key: string | null
  created_at: string
}

export type EndpointRow = {
  id: string
  url: string
  description: string | null
  events: string[]
  active: boolean
  disabled_reason: string | null
  consecutive_failures: number
  api_version: string
  created_at: string
  updated_at: string
  stats: {
    deliveries_24h: number
    succeeded_24h: number
    failed_24h: number
    queue: number
    last_delivery_at: string | null
    last_status: DeliveryStatus | null
  }
}

export type DeliveryStatus = 'pending' | 'sending' | 'retrying' | 'succeeded' | 'failed'

export type AttemptLog = {
  attempt: number
  at?: string
  status?: number
  ms?: number
  error?: string
  ok?: boolean
}

export type DeliveryRow = {
  id: string
  endpoint_id: string
  endpoint_url: string
  event_id: string | null
  event_type: string
  entity_type: string | null
  entity_id: string | null
  payload: Record<string, unknown>
  status: DeliveryStatus
  attempts: number
  max_attempts: number
  next_retry_at: string | null
  last_attempt_at: string | null
  delivered_at: string | null
  response_status: number | null
  response_body: string | null
  response_ms: number | null
  error: string | null
  attempt_log: AttemptLog[]
  is_test: boolean
  created_at: string
}

/** Segredo recém-gerado, mostrado uma única vez. */
export type RevealedSecret = { kind: 'api_key' | 'webhook'; title: string; value: string; hint: string }
