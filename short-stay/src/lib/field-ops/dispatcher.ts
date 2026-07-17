/**
 * FieldOpsDispatcher — o ponto único que normaliza QUALQUER fonte de reserva
 * no ciclo interno, e roteia o "pronto/bloqueado" pro writeback certo.
 *
 * Ingestão:  source.pullChanges(since) → RPC sync_stay (por CanonicalStay).
 *            sync_stay decide created/updated e dispara as transições; um
 *            checkout aciona o trigger que cria o turnover (SS-2).
 * Retorno:   onUnitReady / onUnitBlocked → writeback (Noop por padrão).
 *
 * O núcleo depende só das interfaces; o dispatcher só orquestra.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildSource, buildWriteback, type OperatorConfig } from './factory'
import type { ReservationSource } from './reservation-source'
import type { OperationalWriteback } from './operational-writeback'
import type { DateRange } from './canonical-stay'

export interface SyncResult {
  pulled: number
  ingested: number
  errors: number
}

export class FieldOpsDispatcher {
  readonly source: ReservationSource
  readonly writeback: OperationalWriteback

  constructor(
    private readonly db: SupabaseClient,
    private readonly operator: OperatorConfig,
    private readonly log: (msg: string) => void = () => {},
  ) {
    this.source = buildSource(operator, db)
    this.writeback = buildWriteback(operator, log)
  }

  /** Puxa mudanças da fonte e normaliza cada uma via sync_stay. */
  async sync(since: Date): Promise<SyncResult> {
    const stays = await this.source.pullChanges(since)
    let ingested = 0
    let errors = 0
    for (const s of stays) {
      const { error } = await this.db.rpc('sync_stay', {
        p_operator_id: s.operatorId,
        p_unit_id: s.unitId,
        p_check_in: s.checkIn,
        p_check_out: s.checkOut,
        p_status: s.status,
        p_source: s.source,
        p_external_id: s.externalId ?? null,
        p_guest_name: s.guestName ?? null,
        p_guest_ref: s.guestRef ?? null,
      })
      if (error) {
        errors++
        this.log(`[dispatcher] sync_stay falhou (${s.externalId ?? s.unitId}): ${error.message}`)
      } else {
        ingested++
      }
    }
    return { pulled: stays.length, ingested, errors }
  }

  /** Unidade ficou pronta → devolve ao destino de writeback. */
  onUnitReady(unitId: string): Promise<void> {
    return this.writeback.markUnitReady(unitId)
  }

  /** Unidade bloqueada (manutenção) → bloqueia no destino de writeback. */
  onUnitBlocked(unitId: string, range: DateRange, reason: string): Promise<void> {
    return this.writeback.markUnitBlocked(unitId, range, reason)
  }
}
