/**
 * Tipos do portal do hóspede (/stay/[token]) e do upsell — compartilhados
 * entre rotas de API (servidor) e telas (cliente). Espelham o JSON das RPCs
 * da migration 108 (stay_portal_get, upsell_*). Sem segredos aqui.
 */

export type StayPhase = 'pre_arrival' | 'in_stay' | 'post_stay' | 'closed'

export type UpsellCategory =
  | 'early_checkin'
  | 'late_checkout'
  | 'upgrade'
  | 'breakfast'
  | 'transfer'
  | 'spa'
  | 'experience'
  | 'extra'

export type PricingUnit = 'per_stay' | 'per_night' | 'per_guest' | 'per_guest_night'
export type DisplayWindow = 'pre_arrival' | 'in_stay' | 'both'
export type UpsellOrderStatus = 'requested' | 'confirmed' | 'fulfilled' | 'declined' | 'cancelled'
export type UpsellPaymentStatus = 'unpaid' | 'pending' | 'paid' | 'simulated' | 'failed'
export type RequestCategory = 'housekeeping' | 'maintenance' | 'amenity' | 'other'
export type RequestStatus = 'open' | 'in_progress' | 'done' | 'cancelled'
export type CheckoutStatus = 'started' | 'pending_payment' | 'scheduled' | 'requested' | 'completed' | 'cancelled'
export type PayMethod = 'pix' | 'card'

/** Dados de cobrança pendente (Pix / link de cartão) para retomar o pagamento. */
export type PaymentInfo = {
  pix?: { copyPaste: string; qrCodeBase64?: string; expiresAt?: string }
  checkoutUrl?: string
  boletoUrl?: string
  error?: string
}

export type StayOffer = {
  id: string
  category: UpsellCategory
  title: string
  description: string | null
  price: number
  pricing_unit: PricingUnit
  requires_approval: boolean
  icon: string
  image_url: string | null
  terms: string | null
  max_quantity: number
  default_quantity: number
  multiplier: number
  needs_schedule: boolean
}

export type StayOrder = {
  id: string
  title: string
  category: UpsellCategory
  quantity: number
  nights: number
  total_amount: number
  status: UpsellOrderStatus
  payment_mode: 'room_charge' | 'online'
  payment_status: UpsellPaymentStatus
  payment_info: PaymentInfo
  requested_for: string | null
  staff_notes: string | null
  created_at: string
  icon: string | null
}

export type StayFolioItem = {
  id: string
  kind: string
  description: string
  posted_at: string
  quantity: number
  unit_price: number
  amount: number
}

export type StayRequest = {
  id: string
  category: RequestCategory
  item_code: string
  label: string
  note: string | null
  preferred_time: string | null
  created_at: string
  status: RequestStatus
}

export type StayMenuItem = {
  id: string
  name: string
  description: string | null
  price: number
  allergens: string[] | null
  is_signature: boolean
  prep_minutes: number | null
  photo_url: string | null
}

export type StayOutlet = {
  id: string
  name: string
  kind: string
  description: string | null
  opens_at: string | null
  closes_at: string | null
  open_now: boolean
  service_charge_pct: number
  categories: { id: string; name: string; kind: string; items: StayMenuItem[] }[]
}

export type StayRoomServiceOrder = {
  id: string
  number: string
  status: string
  total: number
  opened_at: string
  outlet: string | null
  items: { name: string; quantity: number }[]
}

export type StayPortal = {
  ok: true
  phase: StayPhase
  today: string
  token_expires_at: string
  hotel: {
    property_id: string
    name: string
    location: string | null
    address: string | null
    phone: string | null
    email: string | null
    photo_url: string | null
    wifi_name: string | null
    wifi_password: string | null
    check_in_time: string
    check_out_time: string
    breakfast_included: boolean
    breakfast_start: string | null
    breakfast_end: string | null
    house_rules: string | null
    parking: string | null
  }
  guest: { first_name: string | null; full_name: string | null; has_email: boolean; has_phone: boolean }
  reservation: {
    id: string
    code: string
    status: string
    check_in_date: string
    check_out_date: string
    nights: number
    remaining_nights: number
    adults: number
    children: number
    room_number: string | null
    room_type: string | null
    arrival_time_estimate: string | null
  }
  folio: {
    id: string
    status: string
    total_charges: number
    total_payments: number
    balance: number
    items: StayFolioItem[]
  } | null
  requests: StayRequest[]
  offers: StayOffer[]
  orders: StayOrder[]
  room_service: {
    available: boolean
    reason: 'requires_checkin' | 'room_not_assigned' | 'no_menu' | null
    outlets: StayOutlet[]
    orders: StayRoomServiceOrder[]
  }
  checkout: {
    available: boolean
    opens_on: string
    departure_day: boolean
    balance: number
    state: {
      id: string
      status: CheckoutStatus
      payment_status: 'none' | 'pending' | 'paid' | 'simulated' | 'failed'
      payment_info: PaymentInfo
      amount_paid: number
      nps_score: number | null
      completed_at: string | null
      requested_at: string | null
      settle_at_desk: boolean
    } | null
  }
  /** Calculado no servidor: o hotel tem gateway de pagamento utilizável? */
  payments: { mode: 'live' | 'sandbox' | 'demo' }
}

export type StayPortalError = { ok: false; error: string }

/** Resultado normalizado de uma cobrança feita pelo portal. */
export type StayChargeOutcome = {
  /** demo = sem gateway: pagamento simulado e registrado. */
  mode: 'live' | 'simulated' | 'demo' | 'error'
  status: 'paid' | 'simulated' | 'pending' | 'failed'
  pix?: PaymentInfo['pix']
  checkoutUrl?: string
  error?: string
}

// ─── Gerente ─────────────────────────────────────────────────────────

export type UpsellOffer = {
  id: string
  property_id: string
  category: UpsellCategory
  title: string
  description: string | null
  price: number
  pricing_unit: PricingUnit
  display_window: DisplayWindow
  show_days_before: number
  min_nights: number
  max_quantity: number
  max_per_stay: number
  requires_approval: boolean
  eligible_room_type_ids: string[]
  target_room_type_id: string | null
  spa_treatment_id: string | null
  icon: string
  image_url: string | null
  terms: string | null
  metadata: Record<string, unknown>
  active: boolean
  sort_order: number
  orders_count: number
  revenue: number
  target_room_type_name: string | null
  spa_treatment_name: string | null
}

export type UpsellOrderRow = {
  id: string
  offer_id: string | null
  reservation_id: string
  category: UpsellCategory
  title: string
  quantity: number
  nights: number
  unit_price: number
  total_amount: number
  status: UpsellOrderStatus
  stay_phase: 'pre_arrival' | 'in_stay'
  source: 'portal' | 'staff'
  payment_mode: 'room_charge' | 'online'
  payment_status: UpsellPaymentStatus
  requested_for: string | null
  guest_notes: string | null
  staff_notes: string | null
  decided_at: string | null
  fulfilled_at: string | null
  created_at: string
  folio_item_id: string | null
  linked_entity_type: string | null
  linked_entity_id: string | null
  confirmation_code: string
  check_in_date: string
  check_out_date: string
  reservation_status: string
  guest_name: string | null
  room_number: string | null
  icon: string | null
  decided_by_name: string | null
}

export type UpsellDashboard = {
  period_days: number
  revenue: number
  orders: number
  orders_sold: number
  pending_approval: number
  avg_ticket: number
  portals_opened: number
  portals_sent: number
  converted_reservations: number
  conversion_rate: number
  by_category: { category: UpsellCategory; revenue: number; orders: number }[]
  requests_open: number
  express_checkouts: number
  avg_nps: number | null
}

export type PortalCandidate = {
  reservation_id: string
  confirmation_code: string
  status: string
  phase: StayPhase
  check_in_date: string
  check_out_date: string
  nights: number
  guest_name: string | null
  has_email: boolean
  has_phone: boolean
  room_number: string | null
  has_link: boolean
  open_count: number | null
  last_opened_at: string | null
  sent_at: string | null
  sent_via: string | null
  orders_count: number
}

export type PortalActivity = {
  requests: (StayRequest & {
    reservation_id: string
    room_number: string | null
    confirmation_code: string
    guest_name: string | null
    linked_entity_type: string | null
    linked_entity_id: string | null
  })[]
  checkouts: {
    id: string
    reservation_id: string
    status: CheckoutStatus
    balance_at_start: number
    amount_paid: number
    payment_status: string
    settle_at_desk: boolean
    nps_score: number | null
    rating_room: number | null
    rating_staff: number | null
    rating_cleanliness: number | null
    feedback: string | null
    requested_at: string | null
    completed_at: string | null
    updated_at: string
    confirmation_code: string
    check_out_date: string
    reservation_status: string
    guest_name: string | null
    room_number: string | null
  }[]
}

export type SendLinkResult =
  | { ok: true; url: string; channel: string; simulated: boolean; demo: boolean }
  | { ok: false; error: string; url?: string }

// ─── Rótulos (PT — passam por tt() na UI) ────────────────────────────

export const CATEGORY_LABEL: Record<UpsellCategory, string> = {
  early_checkin: 'Early check-in',
  late_checkout: 'Late check-out',
  upgrade: 'Upgrade',
  breakfast: 'Café da manhã',
  transfer: 'Transfer',
  spa: 'Spa',
  experience: 'Experiência',
  extra: 'Extras',
}

export const CATEGORY_ICON: Record<UpsellCategory, string> = {
  early_checkin: 'Sunrise',
  late_checkout: 'Sunset',
  upgrade: 'Crown',
  breakfast: 'Coffee',
  transfer: 'Car',
  spa: 'Flower2',
  experience: 'Map',
  extra: 'Gift',
}

export const UNIT_LABEL: Record<PricingUnit, string> = {
  per_stay: 'por estadia',
  per_night: 'por noite',
  per_guest: 'por pessoa',
  per_guest_night: 'por pessoa / noite',
}

export const WINDOW_LABEL: Record<DisplayWindow, string> = {
  pre_arrival: 'Pré-chegada',
  in_stay: 'Durante a estadia',
  both: 'Pré-chegada e estadia',
}

export const ORDER_STATUS_LABEL: Record<UpsellOrderStatus, string> = {
  requested: 'Aguardando',
  confirmed: 'Confirmado',
  fulfilled: 'Concluído',
  declined: 'Recusado',
  cancelled: 'Cancelado',
}

export const PAYMENT_STATUS_LABEL: Record<UpsellPaymentStatus, string> = {
  unpaid: 'Na conta do quarto',
  pending: 'Pagamento pendente',
  paid: 'Pago online',
  simulated: 'Pago · demonstração',
  failed: 'Pagamento falhou',
}

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  open: 'Recebido',
  in_progress: 'Em andamento',
  done: 'Concluído',
  cancelled: 'Cancelado',
}

/** Catálogo de solicitações do portal (códigos aceitos por stay_request_create). */
export const REQUEST_CATALOG: { category: RequestCategory; code: string; label: string; icon: string }[] = [
  { category: 'housekeeping', code: 'cleaning', label: 'Arrumação do quarto', icon: 'Sparkles' },
  { category: 'housekeeping', code: 'turn_down', label: 'Arrumação noturna', icon: 'Moon' },
  { category: 'housekeeping', code: 'towels', label: 'Toalhas extras', icon: 'Bath' },
  { category: 'housekeeping', code: 'linen', label: 'Troca de roupa de cama', icon: 'BedDouble' },
  { category: 'amenity', code: 'pillow', label: 'Travesseiro extra', icon: 'Bed' },
  { category: 'amenity', code: 'blanket', label: 'Cobertor extra', icon: 'Layers' },
  { category: 'amenity', code: 'toiletries', label: 'Amenidades de banho', icon: 'Droplets' },
  { category: 'amenity', code: 'crib', label: 'Berço no quarto', icon: 'Baby' },
  { category: 'amenity', code: 'iron', label: 'Ferro e tábua de passar', icon: 'Shirt' },
  { category: 'amenity', code: 'adapter', label: 'Adaptador de tomada', icon: 'Plug' },
  { category: 'maintenance', code: 'ac', label: 'Ar-condicionado', icon: 'AirVent' },
  { category: 'maintenance', code: 'shower', label: 'Chuveiro ou água quente', icon: 'ShowerHead' },
  { category: 'maintenance', code: 'tv', label: 'TV ou streaming', icon: 'Tv' },
  { category: 'maintenance', code: 'wifi', label: 'Wi-fi', icon: 'Wifi' },
  { category: 'maintenance', code: 'lighting', label: 'Iluminação', icon: 'Lightbulb' },
  { category: 'maintenance', code: 'other', label: 'Outro reparo', icon: 'Wrench' },
  { category: 'other', code: 'other', label: 'Outro pedido', icon: 'ConciergeBell' },
]

export function unitMultiplierLabel(unit: PricingUnit, multiplier: number, quantity: number): string {
  const parts: string[] = []
  if (unit === 'per_guest' || unit === 'per_guest_night') parts.push(`${quantity} ${quantity === 1 ? 'pessoa' : 'pessoas'}`)
  else if (quantity > 1) parts.push(`${quantity}x`)
  if (unit === 'per_night' || unit === 'per_guest_night') parts.push(`${multiplier} ${multiplier === 1 ? 'noite' : 'noites'}`)
  return parts.join(' · ')
}

export const brl = (n: number) =>
  (Number.isFinite(n) ? n : 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
