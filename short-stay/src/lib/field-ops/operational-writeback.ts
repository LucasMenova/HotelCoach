/**
 * OperationalWriteback — a fronteira de RETORNO.
 *
 * Quando a unidade fica "pronta" (ou é bloqueada por manutenção), o núcleo
 * emite um sinal cujo DESTINO é pluggável:
 *   · cenário camada  → escreve bloqueio/liberação no calendário do PMS
 *                        externo (StaysCalendarWriteback — SS-9)
 *   · cenário PMS     → atualiza o motor de disponibilidade interno
 *   · dev             → NoopWriteback (só loga)
 *
 * O núcleo depende SÓ desta interface.
 */
import type { DateRange } from './canonical-stay'

export type WritebackKind = 'noop' | 'stays_calendar' | 'domus_availability'

export interface OperationalWriteback {
  readonly kind: WritebackKind
  markUnitBlocked(unitId: string, range: DateRange, reason: string): Promise<void>
  markUnitReady(unitId: string): Promise<void>
}

/**
 * NoopWriteback — default. Não escreve em lugar nenhum externo; só registra
 * a intenção (útil pra dev e pro piloto antes das credenciais reais).
 */
export class NoopWriteback implements OperationalWriteback {
  readonly kind = 'noop' as const

  constructor(private readonly log: (msg: string) => void = () => {}) {}

  async markUnitBlocked(unitId: string, range: DateRange, reason: string): Promise<void> {
    this.log(`[noop-writeback] block ${unitId} ${range.start}→${range.end}: ${reason}`)
  }

  async markUnitReady(unitId: string): Promise<void> {
    this.log(`[noop-writeback] ready ${unitId}`)
  }
}
