import { serviceClient } from './db.ts'

export type EventType =
  // identity
  | 'user.created' | 'user.login' | 'user.logout' | 'user.login_failed'
  | 'membership.granted' | 'membership.revoked' | 'role.changed'
  // finance
  | 'expense.registered' | 'expense.approved' | 'expense.rejected'
  | 'approval.requested' | 'approval.decided'
  | 'capex.proposed' | 'capex.completed' | 'budget.updated'
  | 'digest.generated' | 'deviation.detected'
  // operations
  | 'ticket.opened' | 'ticket.assigned' | 'ticket.resolved'
  | 'preventive.due' | 'checklist.started' | 'checklist.completed'
  | 'inventory.added' | 'inventory.depleted' | 'delivery.received' | 'guest.arrived'
  | 'staff.added' | 'staff.removed' | 'staff.updated'
  // HR — D2 Phase 1
  | 'shift.scheduled' | 'shift.cancelled'
  | 'time.clock_in' | 'time.clock_out'
  | 'cert.added' | 'cert.expiring'
  // wellness
  | 'session.completed' | 'equipment.maintenance_due'
  | 'automation.triggered' | 'automation.toggled' | 'webhook.received'
  // platform
  | 'notification.sent' | 'ocr.processed' | 'document.uploaded' | 'export.generated'
  // PMS — reservations
  | 'reservation.created' | 'reservation.confirmed' | 'reservation.updated'
  | 'reservation.cancelled' | 'reservation.checked_in' | 'reservation.checked_out'
  | 'reservation.no_show'
  // PMS — rooms & inventory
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

export interface EmitEventInput {
  type: EventType
  sourceService: 'identity' | 'finance-intel' | 'operations' | 'wellness' | 'platform' | 'pms'
  propertyId?: string | null
  actorId?: string | null
  actorRole?: string | null
  entityType?: string
  entityId?: string
  payload?: Record<string, unknown>
  correlationId?: string
  ip?: string
  userAgent?: string
}

/**
 * Fire-and-forget event log writer.
 * Never throws — if log fails, main operation continues.
 */
export async function emitEvent(input: EmitEventInput): Promise<void> {
  try {
    const client = serviceClient()
    const { error } = await client.from('event_log').insert({
      event_type: input.type,
      source_service: input.sourceService,
      property_id: input.propertyId || null,
      actor_id: input.actorId || null,
      actor_role: input.actorRole || null,
      entity_type: input.entityType || null,
      entity_id: input.entityId || null,
      payload: input.payload || {},
      correlation_id: input.correlationId || null,
      ip: input.ip || null,
      user_agent: input.userAgent || null,
    })
    if (error) console.error('[emitEvent] insert failed:', error.message)
  } catch (e) {
    console.error('[emitEvent] exception:', e instanceof Error ? e.message : String(e))
  }
}
