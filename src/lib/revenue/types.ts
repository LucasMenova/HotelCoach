// Tipos das RPCs de revenue/IA (migration 119). Compartilhado entre telas.

export type RmsDriver = { key: string; label: string; impact_pct: number; detail: string }

export type RmsRecommendation = {
  id: string
  stay_date: string
  room_type_id: string
  room_type_name: string
  current_price: number
  recommended_price: number
  floor_price: number
  ceiling_price: number
  delta_pct: number
  action: 'increase' | 'decrease' | 'hold'
  confidence: number
  inventory: number
  otb: number
  occupancy_pct: number
  pickup_7d: number
  stly_otb: number
  comp_median: number | null
  event_name: string | null
  drivers: RmsDriver[]
  explanation: string
  status: 'pending' | 'applied' | 'rejected' | 'superseded' | 'expired'
  applied_price: number | null
  apply_mode: 'manual' | 'autopilot' | null
  decided_at: string | null
  feedback: string | null
  created_at: string
}

export type RmsRun = {
  id: string
  generated_at: string
  horizon_days: number
  strategy: string
  mode: string
  trigger: string
  recommendations: number
  changes: number
  autopilot_applied: number
  autopilot_skipped: number
}

export type RmsListResponse = {
  ok: boolean
  rows: RmsRecommendation[]
  counts: { pending: number; increase: number; decrease: number; hold: number; applied: number; rejected: number }
  last_run: RmsRun | null
  mode: 'manual' | 'autopilot'
  strategy: 'conservadora' | 'moderada' | 'arrojada'
}

export type RmsSummary = {
  ok: boolean
  mode: 'manual' | 'autopilot'
  strategy: string
  pending: number
  pending_14d: number
  increase: number
  decrease: number
  last_run_at: string | null
  applied_7d: number
  alerts_open: number
  parity_open: number
  competitors: number
}

export type RevSettings = {
  mode: 'manual' | 'autopilot'
  strategy: 'conservadora' | 'moderada' | 'arrojada'
  target_occupancy: number
  max_change_pct: number
  autopilot_max_change_pct: number
  autopilot_min_days_out: number
  autopilot_max_per_run: number
  autopilot_min_confidence: number
  parity_tolerance_pct: number
  rounding: 1 | 5 | 10
  horizon_days: number
  updated_at: string | null
  updated_by: string | null
}

export type RevLimit = {
  room_type_id: string
  room_type_name: string
  default_price: number
  floor_price: number
  ceiling_price: number
  custom: boolean
}

export type Competitor = {
  id: string
  name: string
  url: string | null
  stars: number | null
  distance_km: number | null
  room_category: string | null
  weight: number
  active: boolean
  notes: string | null
  external_ref: string | null
  observations: number
  last_collected_at: string | null
  avg_next_7d: number | null
}

export type CompCell = { price: number | null; sold_out: boolean; channel: string; collected_at: string; source: string }

export type CompGridDay = {
  date: string
  our_price: number | null
  comp: Record<string, CompCell>
  median: number | null
  min: number | null
  max: number | null
  sold_out: number
  gap_pct: number | null
  rank: number | null
  event: string | null
}

export type CompGrid = {
  ok: boolean
  base_room_type_id: string | null
  base_room_type_name: string | null
  competitors: { id: string; name: string; stars: number | null; distance_km: number | null }[]
  days: CompGridDay[]
}

export type ParityRow = {
  id: string
  stay_date: string
  room_type_id: string
  room_type_name: string
  channel: string
  ota_price: number
  direct_price: number
  current_direct_price: number | null
  diff_pct: number
  status: 'ok' | 'undercut' | 'above'
  source: string
  collected_at: string
}

export type ParityOverview = {
  ok: boolean
  rows: ParityRow[]
  counts: { total: number; ok: number; undercut: number; above: number; parity_index: number | null }
  channels: { channel: string; total: number; undercut: number; avg_diff_pct: number }[]
}

export type RevAlert = {
  id: string
  kind: 'parity' | 'compset' | 'rms' | 'pickup'
  severity: 'low' | 'medium' | 'high'
  title: string
  detail: string | null
  stay_date: string | null
  ref_id: string | null
  status: 'open' | 'acknowledged' | 'resolved'
  created_at: string
  resolved_at: string | null
}

export type RevEvent = {
  id: string
  name: string
  kind: 'feriado_nacional' | 'feriado_estadual' | 'feriado_municipal' | 'evento' | 'alta_temporada' | 'baixa_temporada'
  date_start: string
  date_end: string
  impact_pct: number
  city: string | null
  notes: string | null
  scope: 'nacional' | 'hotel'
}

export type RateChange = {
  id: string
  recommendation_id: string | null
  stay_date: string
  room_type_id: string
  room_type_name: string
  old_price: number
  new_price: number
  delta_pct: number | null
  rates_updated: number
  mode: 'manual' | 'autopilot' | 'undo'
  actor_name: string | null
  reason: string | null
  reverted_at: string | null
  created_at: string
}

export type McpEndpointInfo = {
  ok: boolean
  endpoint: {
    enabled: boolean
    has_key: boolean
    key_prefix: string | null
    rate_limit_per_min: number
    booking_base_url: string | null
    instructions: string | null
    requests_total: number
    rotated_at: string | null
    last_used_at: string | null
    updated_at: string | null
  }
  recent: { tool: string; status: string; client_name: string | null; created_at: string }[]
  stats: { calls_24h: number; calls_7d: number; ok_7d: number; blocked_7d: number }
}

export const CHANNEL_LABEL: Record<string, string> = {
  booking_com: 'Booking.com',
  expedia: 'Expedia',
  decolar: 'Decolar',
  airbnb: 'Airbnb',
  agoda: 'Agoda',
  hoteis_com: 'Hoteis.com',
  google: 'Google',
  site: 'Site próprio',
  other: 'Outro',
}

export const OTA_CHANNELS = ['booking_com', 'expedia', 'decolar', 'airbnb', 'agoda', 'hoteis_com', 'google', 'other'] as const
export const COMP_CHANNELS = ['booking_com', 'expedia', 'decolar', 'airbnb', 'agoda', 'hoteis_com', 'google', 'site', 'other'] as const
