/**
 * Tipos do motor de reservas direto (/book/[slug], migration 116).
 * Compartilhado entre navegador e servidor — sem segredos.
 */

export type MealPlan = 'ep' | 'cp' | 'ap' | 'map' | 'ai'

export type Policy = {
  code: string
  name: string
  description?: string | null
  refundable: boolean
  free_until_hours: number | null
  free_until: string | null
  late_cancel_fee_pct: number
  no_show_fee_pct: number
}

export type EngineRoomType = {
  id: string
  code: string
  name: string
  description?: string | null
  max_occupancy: number
  max_adults: number
  max_children: number
  size_sqm?: number | null
  amenities: string[]
  photo_urls: string[]
  default_price?: number | null
  rooms: number
}

export type EngineRatePlan = {
  id: string
  code: string
  name: string
  description?: string | null
  meal_plan: MealPlan
  refundable: boolean
  min_los: number
  advance_purchase_days: number
}

export type EngineExtra = {
  id: string
  code: string
  name: string
  description?: string | null
  icon: string
  price: number
  pricing: 'per_stay' | 'per_night' | 'per_guest' | 'per_guest_night'
  max_qty: number
  only_meal_plans: MealPlan[] | null
}

export type EnginePackage = {
  id: string
  code: string
  name: string
  description?: string | null
  min_nights: number
  max_nights: number | null
  discount_type: 'percent' | 'fixed' | 'free_nights'
  discount_value: number
  includes_breakfast: boolean
  includes_parking: boolean
  includes_late_checkout: boolean
  valid_to?: string | null
}

export type EngineConfig = {
  slug: string
  headline?: string | null
  about?: string | null
  accent_color: string
  logo_url?: string | null
  cover_url?: string | null
  payment_mode: 'deposit' | 'full' | 'choice'
  deposit_pct: number
  payment_methods: ('pix' | 'card')[]
  hold_minutes: number
  payment_window_minutes: number
  max_rooms: number
  max_nights: number
  max_advance_days: number
  min_advance_hours: number
  service_fee_pct: number
  service_fee_label: string
  withdrawal_days: number
  terms_text?: string | null
  contact_email?: string | null
  contact_phone?: string | null
}

export type EnginePublic = {
  ok: true
  preview: boolean
  property: { id: string; name: string; location: string; photo_url?: string | null }
  engine: EngineConfig
  hotel: {
    legal_name?: string | null
    trade_name?: string | null
    cnpj?: string | null
    cadastur_code?: string | null
    star_rating?: number | null
    check_in_time: string
    check_out_time: string
    timezone: string
    today: string
    address?: string | null
    phone?: string | null
    email?: string | null
  }
  policies: Record<string, unknown>
  room_types: EngineRoomType[]
  rate_plans: EngineRatePlan[]
  extras: EngineExtra[]
  packages: EnginePackage[]
}

export type EngineUnavailable = {
  ok: false
  error: 'not_found' | 'not_published' | string
  property?: { name: string; location?: string }
  engine?: Partial<EngineConfig>
}

export type CalendarDay = {
  date: string
  available: number
  min_price: number | null
  closed: boolean
  cta: boolean
  min_los: number | null
}

export type OfferReason =
  | 'occupancy'
  | 'plan_not_valid'
  | 'advance_purchase'
  | 'too_far'
  | 'stop_sell'
  | 'closed_to_arrival'
  | 'closed_to_departure'
  | 'no_rate'
  | 'min_los'
  | 'max_los'
  | 'sold_out'

export type Offer = {
  kind: 'plan' | 'package'
  rate_plan_id: string
  rate_plan_name: string
  rate_plan_code: string
  description?: string | null
  meal_plan: MealPlan
  refundable: boolean
  package_id: string | null
  package_name: string | null
  perks: ('breakfast' | 'parking' | 'late_checkout')[]
  ok: boolean
  reason: OfferReason | null
  reason_value: number | null
  available: number
  subtotal: number
  discount: number
  promo_discount: number
  net: number
  fee: number
  total: number
  nightly_avg: number | null
  policy: Policy
}

export type PromoResult = {
  ok: boolean
  kind?: 'promo' | 'package'
  code: string
  name?: string
  description?: string | null
  discount_type?: 'percent' | 'fixed'
  discount_value?: number
  min_total_amount?: number
  reason?: string
  value?: string | number
  status?: 'applied' | 'invalid' | 'not_applicable' | 'min_total' | 'package_available'
  discount?: number
  package_id?: string
}

export type SearchResult = {
  ok: true
  preview: boolean
  check_in: string
  check_out: string
  nights: number
  adults: number
  children: number
  fee_pct: number
  promo: PromoResult | null
  room_types: { room_type_id: string; available: number; fits: boolean; offers: Offer[] }[]
}

export type QuoteRoom = {
  index: number
  room_type_id: string
  room_type_name: string
  room_type_code: string
  rate_plan_id: string
  rate_plan_name: string
  meal_plan: MealPlan
  refundable: boolean
  package_id: string | null
  package_name: string | null
  package_perks: string[]
  adults: number
  children: number
  nightly: { date: string; gross: number; discount: number; price: number }[]
  subtotal: number
  package_discount: number
  promo_discount: number
  discount: number
  net: number
  fee: number
  total: number
  policy: Policy
}

export type QuoteExtra = {
  id: string
  code: string
  name: string
  icon: string
  pricing: EngineExtra['pricing']
  unit_price: number
  qty: number
  multiplier: number
  amount: number
}

export type Quote = {
  ok: true
  check_in: string
  check_out: string
  nights: number
  currency: 'BRL'
  guests: number
  rooms: QuoteRoom[]
  extras: QuoteExtra[]
  promo: PromoResult | null
  totals: {
    rooms_gross: number
    package_discount: number
    promo_discount: number
    discount: number
    rooms_net: number
    extras: number
    extras_fee: number
    fee: number
    fee_pct: number
    fee_label: string
    total: number
    deposit: number
    deposit_pct: number
  }
}

export type CartRoom = {
  key: string
  room_type_id: string
  rate_plan_id: string
  package_id: string | null
  adults: number
  children: number
}

export type Attribution = Partial<Record<
  'utm_source' | 'utm_medium' | 'utm_campaign' | 'utm_content' | 'utm_term' | 'gclid' | 'fbclid' |
  'referrer' | 'landing' | 'embed_host' | 'device', string
>>

export type BookingStatus = 'pending_payment' | 'confirmed' | 'cancelled' | 'expired'

export type BookingCharge = {
  payment_id: string
  kind: 'deposit' | 'full' | 'balance'
  amount: number
  method: 'pix' | 'card'
  simulated: boolean
  status: string
  pix_copy_paste?: string | null
  pix_qr_base64?: string | null
  checkout_url?: string | null
  expires_at?: string | null
  paid_at?: string | null
  refund_amount?: number | null
}

export type CancelPreview = {
  allowed: boolean
  reason?: string
  kind?: 'unpaid' | 'withdrawal' | 'free' | 'partial' | 'full'
  withdrawal_until?: string | null
  free_until?: string | null
  fee_policy?: number
  fee_retained?: number
  refund?: number
  paid?: number
  rooms?: { index: number; room_type_name: string; pct: number; fee: number; policy: string }[]
}

export type BookingView = {
  id: string
  code: string
  status: BookingStatus
  property_id: string
  created_at: string
  confirmed_at: string | null
  cancelled_at: string | null
  cancelled_by: 'guest' | 'hotel' | 'system' | null
  cancel_reason: string | null
  cancel_fee: number | null
  needs_refund: boolean
  check_in: string
  check_out: string
  nights: number
  rooms_count: number
  adults: number
  children: number
  guest: { name: string; email: string; phone: string | null; arrival_time: string | null; special_requests: string | null }
  quote: Quote
  rooms: { position: number; code: string; status: string; reservation_id: string }[]
  payment: {
    option: 'deposit' | 'full'
    method: 'pix' | 'card'
    amount_due_now: number
    amount_paid: number
    refunded: number
    balance: number
    deadline: string | null
  }
  charges: BookingCharge[]
  cancel: CancelPreview
  can_edit: boolean
  can_cancel: boolean
  can_pay: boolean
  hotel: {
    name: string
    location: string
    slug: string
    accent_color: string
    logo_url: string | null
    contact_email: string | null
    contact_phone: string | null
    check_in_time: string
    check_out_time: string
    legal_name: string | null
    cnpj: string | null
    withdrawal_days: number
    address: string | null
  }
}

export type ChargeInfo = {
  payment_id: string
  status: string
  simulated: boolean
  pix?: { copyPaste: string; qrCodeBase64?: string; expiresAt?: string }
  checkoutUrl?: string
}
