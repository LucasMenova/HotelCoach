/**
 * Tipos compartilhados do módulo de fechaduras (chave digital).
 * Sem segredos — pode ser importado por UI e servidor.
 */

/** Como o código foi gerado na fechadura. */
export type LockCodeMethod =
  /** Senha escolhida pelo PMS, gravada na fechadura via gateway Wi-Fi (revogável remotamente). */
  | 'custom_gateway'
  /** Senha por período gerada offline pelo algoritmo do provedor (sem gateway; expira sozinha). */
  | 'period_offline'
  /** Sem credenciais: código de demonstração, não abre nenhuma porta. */
  | 'simulated'

export type AccessCodeStatus = 'active' | 'revoked' | 'expiring' | 'expired' | 'failed'

/** Fechadura como o provedor a descreve (lista da conta). */
export type ProviderLock = {
  id: string
  alias: string | null
  name: string | null
  battery: number | null
  hasGateway: boolean
  passcodeVersion: number | null
}

export type IssueKeyInput = {
  reservationId: string
  roomId: string
  sessionId?: string | null
  validFrom: Date
  validUntil: Date
  /** Aparece no nome da senha dentro do app do provedor (ex.: "Hóspede · DOM-S95011"). */
  label?: string | null
  issuedVia?: 'kiosk' | 'front_desk' | 'manager'
}

export type IssuedKey = {
  ok: true
  codeId: string
  code: string
  roomId: string
  lockAlias: string | null
  validFrom: string
  validUntil: string
  provider: string
  method: LockCodeMethod
  simulated: boolean
  /** Orientação extra para o hóspede (ex.: usar em até 24 h). */
  note?: string
}

export type IssueKeyResult =
  | IssuedKey
  | { ok: false; error: string; code: 'no_lock' | 'provider_error' | 'invalid' }

export type RevokeSummary = {
  revoked: number
  /** Sem gateway: não dá para apagar remotamente; o código expira no fim da estadia. */
  expiring: number
  failed: number
}
