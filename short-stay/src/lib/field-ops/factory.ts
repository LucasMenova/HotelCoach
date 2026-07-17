/**
 * Fábrica de adapters — injeta a implementação certa conforme a config do
 * operador (colunas operators.reservation_source / writeback_target).
 *
 * O núcleo nunca instancia um adapter concreto direto; passa pela fábrica.
 * Trocar de cenário = mudar a config do operador, não o código.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ReservationSource } from './reservation-source'
import { ManualSource } from './reservation-source'
import type { OperationalWriteback } from './operational-writeback'
import { NoopWriteback } from './operational-writeback'

export interface OperatorConfig {
  id: string
  reservationSource: 'manual' | 'stays' | 'domus_pms' | 'guesty' | 'hostaway'
  writebackTarget: 'noop' | 'stays_calendar' | 'domus_availability'
}

export function buildSource(op: OperatorConfig, db: SupabaseClient): ReservationSource {
  switch (op.reservationSource) {
    case 'manual':
      return new ManualSource(db, op.id)
    case 'stays':
      // StaysAdapter (polling HTTP Basic) chega no SS-8.
      throw new Error('reservation_source "stays" ainda não implementado (SS-8)')
    default:
      throw new Error(`reservation_source "${op.reservationSource}" ainda não implementado`)
  }
}

export function buildWriteback(
  op: OperatorConfig,
  log: (msg: string) => void = () => {},
): OperationalWriteback {
  switch (op.writebackTarget) {
    case 'noop':
      return new NoopWriteback(log)
    case 'stays_calendar':
      // StaysCalendarWriteback (blocking + cleaningTask*) chega no SS-9.
      throw new Error('writeback_target "stays_calendar" ainda não implementado (SS-9)')
    default:
      throw new Error(`writeback_target "${op.writebackTarget}" ainda não implementado`)
  }
}
