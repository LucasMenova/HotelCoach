/**
 * CONTRATO de chave digital por hotel — usado pelo quiosque, pela recepção e
 * pelo portal do hóspede. SOMENTE servidor.
 *
 *   issueRoomKey()            emite senha temporária válida na janela da estadia
 *   revokeReservationKeys()   revoga as senhas da reserva (check-out)
 *   revokeAccessCode()        revoga uma senha específica
 *   listProviderLocks()       fechaduras da conta do provedor (mapeamento)
 *   checkLocksIntegration()   teste de conexão (para health.server.ts)
 *
 * Sem credenciais (integração `locks` desconectada) tudo funciona em modo
 * demonstração: código de 6 dígitos marcado como simulado, que não abre
 * porta nenhuma. Credenciais vêm de property_integrations via
 * getPropertyIntegration(); o mapeamento quarto ↔ fechadura de room_locks.
 */
import 'server-only'
import { randomInt } from 'crypto'
import { getServiceClient } from '@/lib/supabase'
import { getPropertyIntegration, isUsable, setIntegrationStatus, type PropertyIntegration } from '../credentials.server'
import {
  addCustomPasscode,
  checkTTLock,
  deletePasscode,
  getPeriodPasscode,
  listLocks,
  TTLockError,
} from './ttlock'
import type { IssueKeyInput, IssueKeyResult, LockCodeMethod, ProviderLock, RevokeSummary } from './types'

export type { IssueKeyInput, IssueKeyResult, IssuedKey, ProviderLock, RevokeSummary } from './types'

type RoomLockRow = {
  id: string
  provider: string
  external_lock_id: string
  lock_alias: string | null
  has_gateway: boolean
  active: boolean
}

/** 6 dígitos sem sequências óbvias (123456, 111111, 654321…). */
export function generatePasscode(): string {
  for (;;) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    const digits = code.split('').map(Number)
    const same = digits.every((d) => d === digits[0])
    const asc = digits.every((d, i) => i === 0 || d === (digits[i - 1] + 1) % 10)
    const desc = digits.every((d, i) => i === 0 || d === (digits[i - 1] + 9) % 10)
    if (!same && !asc && !desc) return code
  }
}

async function liveLocks(propertyId: string): Promise<PropertyIntegration | null> {
  const i = await getPropertyIntegration(propertyId, 'locks')
  return isUsable(i) && i.provider === 'ttlock' ? i : null
}

type RecordInput = {
  propertyId: string
  input: IssueKeyInput
  lock: RoomLockRow | null
  provider: string
  code: string | null
  externalId: string | null
  method: LockCodeMethod
  validFrom: Date
  validUntil: Date
  simulated: boolean
  status?: 'active' | 'failed'
  error?: string | null
}

async function recordCode(r: RecordInput): Promise<string | null> {
  const svc = getServiceClient()
  const { data } = await svc.rpc('kiosk_access_code_record', {
    p_property_id: r.propertyId,
    p_reservation_id: r.input.reservationId,
    p_room_id: r.input.roomId,
    p_room_lock_id: r.lock?.id ?? null,
    p_session_id: r.input.sessionId ?? null,
    p_provider: r.provider,
    p_code: r.code,
    p_external_id: r.externalId,
    p_method: r.method,
    p_valid_from: r.validFrom.toISOString(),
    p_valid_until: r.validUntil.toISOString(),
    p_simulated: r.simulated,
    p_status: r.status ?? 'active',
    p_error: r.error ?? null,
    p_issued_via: r.input.issuedVia ?? 'kiosk',
  })
  const res = data as { ok?: boolean; id?: string } | null
  return res?.ok && res.id ? res.id : null
}

export async function issueRoomKey(propertyId: string, input: IssueKeyInput): Promise<IssueKeyResult> {
  if (!(input.validUntil > input.validFrom)) {
    return { ok: false, code: 'invalid', error: 'Janela de validade inválida.' }
  }
  const svc = getServiceClient()
  const { data: lockRow } = await svc
    .from('room_locks')
    .select('id, provider, external_lock_id, lock_alias, has_gateway, active')
    .eq('property_id', propertyId)
    .eq('room_id', input.roomId)
    .maybeSingle()
  const lock = (lockRow as RoomLockRow | null) ?? null
  const integration = await liveLocks(propertyId)
  const label = (input.label ?? 'Hóspede').slice(0, 40)

  // ── Modo demonstração ────────────────────────────────────────────────
  if (!integration) {
    const code = generatePasscode()
    const codeId = await recordCode({
      propertyId, input, lock, provider: 'demo', code, externalId: null, method: 'simulated',
      validFrom: input.validFrom, validUntil: input.validUntil, simulated: true,
    })
    if (!codeId) return { ok: false, code: 'invalid', error: 'Não foi possível registrar a chave.' }
    return {
      ok: true, codeId, code, roomId: input.roomId, lockAlias: lock?.lock_alias ?? null,
      validFrom: input.validFrom.toISOString(), validUntil: input.validUntil.toISOString(),
      provider: 'demo', method: 'simulated', simulated: true,
    }
  }

  if (!lock || !lock.active || lock.provider !== 'ttlock') {
    return { ok: false, code: 'no_lock', error: 'Quarto sem fechadura TTLock mapeada.' }
  }

  // ── TTLock real ─────────────────────────────────────────────────────
  try {
    let code: string
    let externalId: string
    let method: LockCodeMethod
    let note: string | undefined
    let validFrom = input.validFrom
    let validUntil = input.validUntil

    if (lock.has_gateway) {
      method = 'custom_gateway'
      code = generatePasscode()
      try {
        externalId = (await addCustomPasscode(integration, {
          lockId: lock.external_lock_id, code, name: label, start: validFrom, end: validUntil,
        })).keyboardPwdId
      } catch (err) {
        // Colisão com senha existente na fechadura: tenta outro código uma vez.
        if (!(err instanceof TTLockError) || err.errcode === undefined || err.errcode >= 10000) throw err
        code = generatePasscode()
        externalId = (await addCustomPasscode(integration, {
          lockId: lock.external_lock_id, code, name: label, start: validFrom, end: validUntil,
        })).keyboardPwdId
      }
    } else {
      method = 'period_offline'
      const r = await getPeriodPasscode(integration, {
        lockId: lock.external_lock_id, name: label, start: validFrom, end: validUntil,
      })
      code = r.code
      externalId = r.keyboardPwdId
      // A TTLock arredonda para horas cheias.
      validFrom = new Date(Math.floor(validFrom.getTime() / 3_600_000) * 3_600_000)
      validUntil = new Date(Math.ceil(validUntil.getTime() / 3_600_000) * 3_600_000)
      note = 'Use o código pela primeira vez em até 24 horas.'
    }

    const codeId = await recordCode({
      propertyId, input, lock, provider: 'ttlock', code, externalId, method, validFrom, validUntil, simulated: false,
    })
    if (integration.status !== 'connected') await setIntegrationStatus(propertyId, 'locks', 'connected', null)
    if (!codeId) return { ok: false, code: 'invalid', error: 'Senha criada, mas não foi possível registrá-la.' }
    return {
      ok: true, codeId, code, roomId: input.roomId, lockAlias: lock.lock_alias,
      validFrom: validFrom.toISOString(), validUntil: validUntil.toISOString(),
      provider: 'ttlock', method, simulated: false, note,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Falha ao contatar a TTLock.'
    await recordCode({
      propertyId, input, lock, provider: 'ttlock', code: null, externalId: null,
      method: lock.has_gateway ? 'custom_gateway' : 'period_offline',
      validFrom: input.validFrom, validUntil: input.validUntil, simulated: false, status: 'failed', error: message,
    })
    if (err instanceof TTLockError && err.errcode !== undefined && [10001, 10003, 10004, 10007].includes(err.errcode)) {
      await setIntegrationStatus(propertyId, 'locks', 'error', message)
    }
    return { ok: false, code: 'provider_error', error: message }
  }
}

type CodeRow = {
  id: string
  provider: string
  method: LockCodeMethod | null
  simulated: boolean
  external_code_id: string | null
  valid_until: string
  room_locks: { external_lock_id: string; has_gateway: boolean } | { external_lock_id: string; has_gateway: boolean }[] | null
}

async function setStatus(codeId: string, status: 'revoked' | 'expiring' | 'active', error: string | null) {
  await getServiceClient().rpc('kiosk_access_code_set_status', { p_code_id: codeId, p_status: status, p_error: error })
}

const fmtUntil = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo',
  }).format(new Date(iso))

async function revokeRows(propertyId: string, rows: CodeRow[]): Promise<RevokeSummary> {
  const summary: RevokeSummary = { revoked: 0, expiring: 0, failed: 0 }
  if (!rows.length) return summary
  const integration = rows.some((r) => !r.simulated && r.provider === 'ttlock') ? await liveLocks(propertyId) : null

  for (const r of rows) {
    const lock = Array.isArray(r.room_locks) ? r.room_locks[0] : r.room_locks
    if (r.simulated || r.provider !== 'ttlock') {
      await setStatus(r.id, 'revoked', null)
      summary.revoked++
      continue
    }
    if (!integration || !lock || !r.external_code_id) {
      await setStatus(r.id, 'expiring', `Sem acesso à TTLock — expira em ${fmtUntil(r.valid_until)}.`)
      summary.expiring++
      continue
    }
    if (!lock.has_gateway) {
      await setStatus(r.id, 'expiring', `Fechadura sem gateway — expira sozinha em ${fmtUntil(r.valid_until)}.`)
      summary.expiring++
      continue
    }
    try {
      await deletePasscode(integration, { lockId: lock.external_lock_id, keyboardPwdId: r.external_code_id })
      await setStatus(r.id, 'revoked', null)
      summary.revoked++
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao revogar.'
      await setStatus(r.id, 'expiring', `Falha ao revogar (${msg}) — expira em ${fmtUntil(r.valid_until)}.`)
      summary.failed++
    }
  }
  return summary
}

const CODE_SELECT = 'id, provider, method, simulated, external_code_id, valid_until, room_locks(external_lock_id, has_gateway)'

/** Revoga todas as senhas ativas da reserva (check-out). */
export async function revokeReservationKeys(propertyId: string, reservationId: string): Promise<RevokeSummary> {
  const { data } = await getServiceClient()
    .from('room_access_codes')
    .select(CODE_SELECT)
    .eq('property_id', propertyId)
    .eq('reservation_id', reservationId)
    .in('status', ['active', 'expiring'])
  return revokeRows(propertyId, (data ?? []) as unknown as CodeRow[])
}

/** Revoga uma senha específica (gerência). */
export async function revokeAccessCode(propertyId: string, codeId: string): Promise<RevokeSummary | null> {
  const { data } = await getServiceClient()
    .from('room_access_codes')
    .select(CODE_SELECT)
    .eq('property_id', propertyId)
    .eq('id', codeId)
    .in('status', ['active', 'expiring'])
    .maybeSingle()
  if (!data) return null
  return revokeRows(propertyId, [data as unknown as CodeRow])
}

/** Fechaduras da conta TTLock do hotel. Sem credenciais → lista vazia (demo). */
export async function listProviderLocks(
  propertyId: string,
): Promise<{ ok: true; simulated: boolean; locks: ProviderLock[] } | { ok: false; error: string }> {
  const integration = await liveLocks(propertyId)
  if (!integration) return { ok: true, simulated: true, locks: [] }
  try {
    return { ok: true, simulated: false, locks: await listLocks(integration) }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Falha ao contatar a TTLock.' }
  }
}

/** Teste de conexão — pronto para ser registrado em health.server.ts (CHECKS.ttlock). */
export async function checkLocksIntegration(
  i: PropertyIntegration,
): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
  if (i.provider !== 'ttlock') return { ok: false, error: 'Provedor de fechadura não suportado.' }
  return checkTTLock(i)
}
