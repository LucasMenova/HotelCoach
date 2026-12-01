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
  // Mobius Hotel v3 — emitidos por RPCs SQL (migrations 107–120)
  | 'ai.mcp_configured' | 'ai.mcp_key_rotated' | 'ai.review_reply_approved'
  | 'api_key.created' | 'api_key.revoked'
  | 'auth.mfa_member_reset' | 'auth.mfa_policy_updated'
  | 'booking_engine.extra_saved' | 'booking_engine.feed_token_rotated' | 'booking_engine.updated'
  | 'budget.annual_approved'
  | 'campaign.sent'
  | 'channel.connected' | 'channel.mapping_removed' | 'channel.mapping_saved' | 'channel.sales_resumed' | 'channel.sales_stopped'
  | 'city_ledger.folio_transferred' | 'city_ledger.posted'
  | 'cron.job_completed'
  | 'direct_booking.cancelled' | 'direct_booking.confirmed' | 'direct_booking.created' | 'direct_booking.late_payment_unavailable' | 'direct_booking.reinstated' | 'direct_booking.settle_failed'
  | 'equipment.archived' | 'equipment.saved'
  | 'expense.created'
  | 'fb.kds_config_saved' | 'fb.kds_item_updated' | 'fb.kds_ticket_updated' | 'fb.kitchen_sent' | 'fb.print_requested'
  | 'fiscal.invoice_cancelled' | 'fiscal.invoice_queued' | 'fiscal.settings_updated'
  | 'guest_message.received' | 'guest_message.sent'
  | 'inbox.assigned' | 'inbox.closed'
  | 'kiosk.documents_purged'
  | 'mobius.ride_cancelled' | 'mobius.ride_completed' | 'mobius.ride_dispatched' | 'mobius.ride_posted_to_folio' | 'mobius.ride_requested'
  | 'night_audit.closed' | 'night_audit.settings_changed'
  | 'payment.reconciled'
  | 'pre_checkin.completed' | 'pre_checkin.document_accessed' | 'pre_checkin.document_captured' | 'pre_checkin.documents_purged' | 'pre_checkin.settings_updated' | 'pre_checkin.signed'
  | 'preventive.archived' | 'preventive.completed' | 'preventive.saved'
  | 'reservation.channel_review' | 'reservation.modified' | 'reservation.overbooked'
  | 'revenue.comp_rates_imported' | 'revenue.competitor_saved' | 'revenue.rms_applied' | 'revenue.rms_generated' | 'revenue.rms_rejected' | 'revenue.rms_reverted' | 'revenue.settings_updated'
  | 'stay.express_checkout' | 'stay.payment_recorded' | 'stay.portal_link_sent' | 'stay.portal_opened' | 'stay.request_created' | 'stay.room_service_ordered'
  | 'survey.submitted'
  | 'time.manual_entry'
  | 'upsell.offer_saved' | 'upsell.offer_toggled' | 'upsell.ordered' | 'upsell.status_changed'
  | 'user.anonymized'
  | 'waitlist.promoted'
  | 'webhook_endpoint.created' | 'webhook_endpoint.deleted' | 'webhook_endpoint.secret_rotated' | 'webhook_endpoint.updated'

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
