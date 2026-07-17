/**
 * Modelo canônico interno do Domus Short Stay.
 *
 * Toda entidade de operação vive NESTE formato — nunca no formato de um PMS
 * externo. Adapters (StaysAdapter, GuestyAdapter, …) traduzem PRA cá; o
 * núcleo nunca conhece o shape de terceiro.
 */

export type UnitType = 'studio' | 'one_bedroom' | 'two_bedroom' | 'loft' | 'other'

export type ReadinessState =
  | 'dirty'
  | 'cleaning'
  | 'inspection'
  | 'ready'
  | 'blocked_maintenance'

export type StaySource =
  | 'manual'
  | 'stays'
  | 'airbnb'
  | 'booking'
  | 'guesty'
  | 'hostaway'
  | 'domus_pms'

export type StayStatus = 'booked' | 'checked_in' | 'checked_out' | 'cancelled'

/** Reserva mínima — só o que a operação precisa (não é a reserva do PMS). */
export interface CanonicalStay {
  id?: string
  operatorId: string
  unitId: string
  source: StaySource
  externalId?: string | null
  guestName?: string | null
  guestRef?: string | null
  /** ISO date (YYYY-MM-DD) */
  checkIn: string
  /** ISO date (YYYY-MM-DD) */
  checkOut: string
  status: StayStatus
}

export interface Unit {
  id: string
  operatorId: string
  ownerOrgId?: string | null
  buildingId?: string | null
  code: string
  label: string
  unitType: UnitType
  bedrooms: number
  maxOccupancy: number
  sqm?: number | null
  floor?: string | null
  status: 'active' | 'onboarding' | 'paused' | 'offboarded'
}

export interface DateRange {
  /** ISO date (YYYY-MM-DD) */
  start: string
  /** ISO date (YYYY-MM-DD) */
  end: string
}
