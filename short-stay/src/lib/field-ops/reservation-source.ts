/**
 * ReservationSource — a fronteira de INGESTÃO.
 *
 * A operação de campo é disparada por eventos de estadia. De onde esses
 * eventos vêm é pluggável: hoje ManualSource (dev/clientes sem PMS) e, no
 * SS-8, StaysAdapter (polling). Amanhã DomusPmsSource / Guesty / Hostaway.
 *
 * O núcleo depende SÓ desta interface — trocar de cenário = trocar de
 * implementação, não reescrever o núcleo.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CanonicalStay } from './canonical-stay'

export type ReservationSourceKind =
  | 'manual'
  | 'stays'
  | 'domus_pms'
  | 'guesty'
  | 'hostaway'

export interface ReservationSource {
  readonly kind: ReservationSourceKind

  /** Fontes sem webhook (Stays): polling numa janela deslizante. */
  pullChanges(since: Date): Promise<CanonicalStay[]>

  /** Fontes com webhook (Guesty/Hostaway, futuro): push. Opcional. */
  onEvent?(handler: (stay: CanonicalStay) => void): void

  /** Resolve o id do listing externo → unit_id interno. */
  mapUnit(externalListingId: string): Promise<string | null>
}

/**
 * ManualSource — a implementação vazia/dev. Envolve a RPC create_stay.
 * Não tem fonte externa: pullChanges é no-op; stays entram via UI/manual.
 */
export class ManualSource implements ReservationSource {
  readonly kind = 'manual' as const

  constructor(
    private readonly db: SupabaseClient,
    private readonly operatorId: string,
  ) {}

  async pullChanges(_since: Date): Promise<CanonicalStay[]> {
    // Fonte manual não tem o que puxar — reservas entram pela UI.
    return []
  }

  async mapUnit(externalListingId: string): Promise<string | null> {
    const { data, error } = await this.db
      .from('external_refs')
      .select('unit_id')
      .eq('operator_id', this.operatorId)
      .eq('external_listing_id', externalListingId)
      .eq('active', true)
      .maybeSingle()
    if (error || !data) return null
    return data.unit_id as string
  }
}
