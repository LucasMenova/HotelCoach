/**
 * Tipos de evento do barramento interno do Short Stay.
 *
 * Schema canônico único (entity_type/entity_id) — desde o dia 1, sem o drift
 * que o Domus Hotel acumulou. Toda mutação relevante emite um evento (via a
 * RPC emit_event no banco, ou este helper no client/edge).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type EventType =
  // ciclo de estadia
  | 'reservation.created'
  | 'reservation.updated'
  | 'reservation.cancelled'
  | 'stay.checked_in'
  | 'stay.checked_out'
  // unidade
  | 'unit.provisioned'
  | 'unit.ready'
  | 'unit.blocked'
  // tarefa (SS-2+)
  | 'turnover.created'
  | 'turnover.assigned'
  | 'turnover.started'
  | 'turnover.completed'
  // manutenção / inventário (SS-5/6)
  | 'maintenance.opened'
  | 'maintenance.resolved'
  | 'inventory.depleted'
  // custo (SS-10)
  | 'cost.captured'
  // operador
  | 'operator.seeded'

export type EntityType = 'stay' | 'unit' | 'task' | 'operator' | 'cost' | 'maintenance'

export interface EmitEventInput {
  operatorId: string
  type: EventType
  entityType: EntityType
  entityId: string
  payload?: Record<string, unknown>
  correlationId?: string
}

/**
 * Emite um evento via a RPC emit_event (SECURITY DEFINER, append-only).
 * Fire-and-forget: nunca lança — log falho não quebra a operação.
 */
export async function emitEvent(db: SupabaseClient, input: EmitEventInput): Promise<void> {
  try {
    const { error } = await db.rpc('emit_event', {
      p_operator_id: input.operatorId,
      p_event_type: input.type,
      p_entity_type: input.entityType,
      p_entity_id: input.entityId,
      p_payload: input.payload ?? {},
      p_correlation_id: input.correlationId ?? null,
    })
    if (error) console.error('[emitEvent]', error.message)
  } catch (e) {
    console.error('[emitEvent]', e instanceof Error ? e.message : String(e))
  }
}
