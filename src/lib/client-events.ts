// Client-side domain event emitter. Fires-and-forgets events to the
// platform service so the browser's optimistic DataContext writes still
// show up in the audit trail.
//
// Usage (from any component or context):
//   import { emitClientEvent } from '@/lib/client-events'
//   emitClientEvent({
//     type: 'expense.registered',
//     entityType: 'expense', entityId: expense.id,
//     propertyId,
//     payload: { amount: expense.amount, category: expense.category },
//   })
//
// The endpoint rejects event types not in its allow-list and stamps
// actor_id/actor_role server-side, so the caller can't impersonate.

import { supabase } from './supabase'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!

// Must stay in sync with CLIENT_ALLOWED_EVENTS in
// supabase/functions/platform/index.ts — any type here that isn't in the
// server allowlist gets rejected with 403 at runtime.
export type ClientEventType =
  // Finance
  | 'expense.registered'
  | 'approval.requested'
  | 'approval.decided'
  | 'capex.proposed'
  | 'capex.completed'
  | 'budget.updated'
  // Operations
  | 'ticket.opened'
  | 'ticket.resolved'
  | 'inventory.added'
  | 'inventory.depleted'
  | 'delivery.received'
  | 'checklist.started'
  | 'checklist.completed'
  | 'guest.arrived'
  | 'staff.added'
  | 'staff.removed'
  | 'staff.updated'
  // HR — D2 Phase 1
  | 'shift.scheduled'
  | 'shift.cancelled'
  | 'time.clock_in'
  | 'time.clock_out'
  | 'cert.added'
  // Wellness
  | 'session.completed'
  | 'equipment.maintenance_due'
  | 'automation.triggered'
  | 'automation.toggled'
  // Platform
  | 'notification.sent'
  | 'document.uploaded'
  // PMS — reservations
  | 'reservation.created' | 'reservation.confirmed' | 'reservation.updated'
  | 'reservation.cancelled' | 'reservation.checked_in' | 'reservation.checked_out'
  | 'reservation.no_show'
  // PMS — rooms
  | 'room.assigned' | 'room.status_changed' | 'room.housekeeping_updated'
  | 'room_type.created' | 'room_type.updated'
  // PMS — rates
  | 'rate_plan.created' | 'rate_plan.updated' | 'rate_plan.retired'
  | 'rate.updated'
  // PMS — guests
  | 'guest.registered' | 'guest.updated' | 'guest.fnrh_submitted'
  // PMS — folios
  | 'folio.opened' | 'folio.closed' | 'folio.settled' | 'folio.voided'
  | 'folio.charge_posted' | 'folio.payment_posted' | 'folio.adjustment_posted'
  | 'folio.split'
  // PMS — cashier
  | 'cash.closed'

export interface ClientEventInput {
  type: ClientEventType
  propertyId?: string
  entityType?: string
  entityId?: string
  payload?: Record<string, unknown>
}

export function emitClientEvent(input: ClientEventInput): void {
  // Fire-and-forget — never block the UI on telemetry.
  void (async () => {
    try {
      const { data: sess } = await supabase.auth.getSession()
      const token = sess.session?.access_token
      if (!token) return // unauth'd, skip silently

      await fetch(`${SUPABASE_URL}/functions/v1/platform/events/client`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          apikey: PUBLISHABLE_KEY,
        },
        body: JSON.stringify(input),
      })
    } catch (e) {
      console.warn('[events] emitClientEvent failed:', e)
    }
  })()
}
