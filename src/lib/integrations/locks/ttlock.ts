/**
 * Adapter TTLock (Open Platform v3) — SOMENTE servidor.
 *
 * Documentação: https://euopen.ttlock.com/doc (OAuth, keyboardPwd/add,
 * keyboardPwd/get, keyboardPwd/delete, lock/list). Todas as chamadas são
 * POST application/x-www-form-urlencoded; erro vem como { errcode, errmsg }.
 *
 * Credenciais por hotel (property_integrations, kind = 'locks'):
 *   config.username      conta do app TTLock (não a conta de desenvolvedor)
 *   config.api_base      opcional — host regional (default euapi.ttlock.com)
 *   secrets.client_id / client_secret   app criado no Open Platform
 *   secrets.password_md5 senha da conta em MD5 minúsculo (texto puro é
 *                        convertido aqui)
 *
 * O access token (validade padrão de 90 dias) fica em lock_provider_tokens,
 * tabela legível só pelo service role.
 */
import 'server-only'
import { createHash } from 'crypto'
import { getServiceClient } from '@/lib/supabase'
import type { PropertyIntegration } from '../credentials.server'
import type { ProviderLock } from './types'

const DEFAULT_BASE = 'https://euapi.ttlock.com'
/** Hosts oficiais aceitos em config.api_base (evita SSRF por configuração). */
const ALLOWED_HOSTS = new Set(['euapi.ttlock.com', 'api.ttlock.com', 'cnapi.ttlock.com', 'api.sciener.com', 'cnapi.sciener.com'])
const TIMEOUT_MS = 10_000
/** errcodes de token inválido/expirado → renova e tenta de novo uma vez. */
const TOKEN_ERRCODES = new Set([10003, 10004, 10011])

export class TTLockError extends Error {
  errcode?: number
  constructor(message: string, errcode?: number) {
    super(message)
    this.name = 'TTLockError'
    this.errcode = errcode
  }
}

export function ttlockBase(i: PropertyIntegration): string {
  const raw = typeof i.config.api_base === 'string' ? i.config.api_base.trim() : ''
  if (!raw) return DEFAULT_BASE
  try {
    const u = new URL(raw.includes('://') ? raw : `https://${raw}`)
    if (ALLOWED_HOSTS.has(u.hostname)) return `https://${u.hostname}`
  } catch {
    /* host inválido → default */
  }
  return DEFAULT_BASE
}

function passwordMd5(i: PropertyIntegration): string {
  const v = String(i.secrets.password_md5 ?? '').trim()
  if (/^[a-f0-9]{32}$/i.test(v)) return v.toLowerCase()
  return createHash('md5').update(v, 'utf8').digest('hex')
}

type Params = Record<string, string | number | undefined>

async function post<T>(url: string, params: Params): Promise<T> {
  const body = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined) body.set(k, String(v))
  })
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: ctrl.signal,
      cache: 'no-store',
    })
    const text = await res.text()
    let json: Record<string, unknown> | null = null
    try {
      json = JSON.parse(text) as Record<string, unknown>
    } catch {
      json = null
    }
    if (json && typeof json.errcode === 'number' && json.errcode !== 0) {
      throw new TTLockError(String(json.errmsg ?? json.description ?? 'Erro da TTLock.'), json.errcode)
    }
    if (!res.ok) throw new TTLockError(`TTLock respondeu HTTP ${res.status}.`)
    if (!json) throw new TTLockError('Resposta inválida da TTLock.')
    return json as T
  } catch (err) {
    if (err instanceof TTLockError) throw err
    if (err instanceof Error && err.name === 'AbortError') throw new TTLockError('Tempo esgotado ao contatar a TTLock.')
    throw new TTLockError('Falha de rede ao contatar a TTLock.')
  } finally {
    clearTimeout(timer)
  }
}

type TokenResponse = { access_token: string; refresh_token?: string; uid?: number; expires_in?: number }

async function requestToken(i: PropertyIntegration): Promise<TokenResponse> {
  const r = await post<TokenResponse>(`${ttlockBase(i)}/oauth2/token`, {
    client_id: i.secrets.client_id ?? '',
    client_secret: i.secrets.client_secret ?? '',
    username: String(i.config.username ?? ''),
    password: passwordMd5(i),
  })
  if (!r.access_token) throw new TTLockError('A TTLock não devolveu access token.')
  return r
}

/** Access token do hotel (cache em lock_provider_tokens, renova 1 h antes de vencer). */
export async function getAccessToken(i: PropertyIntegration, force = false): Promise<string> {
  const svc = getServiceClient()
  if (!force) {
    const { data } = await svc
      .from('lock_provider_tokens')
      .select('access_token, expires_at')
      .eq('property_id', i.propertyId)
      .eq('provider', 'ttlock')
      .maybeSingle()
    if (data && new Date(data.expires_at as string).getTime() > Date.now() + 3_600_000) {
      return data.access_token as string
    }
  }
  const tok = await requestToken(i)
  const expiresIn = Number(tok.expires_in ?? 7_776_000)
  await svc.from('lock_provider_tokens').upsert({
    property_id: i.propertyId,
    provider: 'ttlock',
    access_token: tok.access_token,
    refresh_token: tok.refresh_token ?? null,
    account_uid: tok.uid != null ? String(tok.uid) : null,
    expires_at: new Date(Date.now() + expiresIn * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  })
  return tok.access_token
}

async function withToken<T>(i: PropertyIntegration, fn: (token: string) => Promise<T>): Promise<T> {
  const token = await getAccessToken(i)
  try {
    return await fn(token)
  } catch (err) {
    if (err instanceof TTLockError && err.errcode !== undefined && TOKEN_ERRCODES.has(err.errcode)) {
      return fn(await getAccessToken(i, true))
    }
    throw err
  }
}

const hourFloor = (d: Date) => {
  const x = new Date(d)
  x.setUTCMinutes(0, 0, 0)
  return x.getTime()
}
const hourCeil = (d: Date) => {
  const x = new Date(d)
  if (x.getUTCMinutes() || x.getUTCSeconds() || x.getUTCMilliseconds()) x.setUTCHours(x.getUTCHours() + 1)
  x.setUTCMinutes(0, 0, 0)
  return x.getTime()
}

/** Lista as fechaduras da conta (até 500). */
export async function listLocks(i: PropertyIntegration): Promise<ProviderLock[]> {
  type Item = {
    lockId: number
    lockAlias?: string
    lockName?: string
    electricQuantity?: number
    hasGateway?: number
    keyboardPwdVersion?: number
  }
  return withToken(i, async (token) => {
    const out: ProviderLock[] = []
    for (let pageNo = 1; pageNo <= 5; pageNo++) {
      const r = await post<{ list?: Item[]; pages?: number }>(`${ttlockBase(i)}/v3/lock/list`, {
        clientId: i.secrets.client_id ?? '',
        accessToken: token,
        pageNo,
        pageSize: 100,
        date: Date.now(),
      })
      for (const l of r.list ?? []) {
        out.push({
          id: String(l.lockId),
          alias: l.lockAlias ?? null,
          name: l.lockName ?? null,
          battery: typeof l.electricQuantity === 'number' ? l.electricQuantity : null,
          hasGateway: l.hasGateway === 1,
          passcodeVersion: typeof l.keyboardPwdVersion === 'number' ? l.keyboardPwdVersion : null,
        })
      }
      if (!r.pages || pageNo >= r.pages) break
    }
    return out
  })
}

/**
 * Senha escolhida pelo PMS, gravada na fechadura pelo gateway (addType 2).
 * Revogável remotamente com deletePasscode.
 */
export async function addCustomPasscode(
  i: PropertyIntegration,
  p: { lockId: string; code: string; name: string; start: Date; end: Date },
): Promise<{ keyboardPwdId: string }> {
  return withToken(i, async (token) => {
    const r = await post<{ keyboardPwdId?: number | string }>(`${ttlockBase(i)}/v3/keyboardPwd/add`, {
      clientId: i.secrets.client_id ?? '',
      accessToken: token,
      lockId: p.lockId,
      keyboardPwd: p.code,
      keyboardPwdName: p.name.slice(0, 50),
      startDate: p.start.getTime(),
      endDate: p.end.getTime(),
      addType: 2,
      date: Date.now(),
    })
    if (r.keyboardPwdId === undefined) throw new TTLockError('A TTLock não confirmou a senha.')
    return { keyboardPwdId: String(r.keyboardPwdId) }
  })
}

/**
 * Senha por período gerada offline (keyboardPwdType 3) — funciona sem
 * gateway. Validade em horas cheias; precisa ser usada pela primeira vez
 * em até 24 h após o início, senão a fechadura a invalida.
 */
export async function getPeriodPasscode(
  i: PropertyIntegration,
  p: { lockId: string; name: string; start: Date; end: Date },
): Promise<{ code: string; keyboardPwdId: string }> {
  return withToken(i, async (token) => {
    const r = await post<{ keyboardPwd?: string; keyboardPwdId?: number | string }>(`${ttlockBase(i)}/v3/keyboardPwd/get`, {
      clientId: i.secrets.client_id ?? '',
      accessToken: token,
      lockId: p.lockId,
      keyboardPwdVersion: 4,
      keyboardPwdType: 3,
      keyboardPwdName: p.name.slice(0, 50),
      startDate: hourFloor(p.start),
      endDate: hourCeil(p.end),
      date: Date.now(),
    })
    if (!r.keyboardPwd) throw new TTLockError('A TTLock não gerou a senha.')
    return { code: String(r.keyboardPwd), keyboardPwdId: String(r.keyboardPwdId ?? '') }
  })
}

/** Apaga a senha pela nuvem (deleteType 2 = via gateway). */
export async function deletePasscode(i: PropertyIntegration, p: { lockId: string; keyboardPwdId: string }): Promise<void> {
  await withToken(i, (token) =>
    post(`${ttlockBase(i)}/v3/keyboardPwd/delete`, {
      clientId: i.secrets.client_id ?? '',
      accessToken: token,
      lockId: p.lockId,
      keyboardPwdId: p.keyboardPwdId,
      deleteType: 2,
      date: Date.now(),
    }),
  )
}

/** Teste de conexão: renova o token e lista uma página de fechaduras. */
export async function checkTTLock(
  i: PropertyIntegration,
): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
  try {
    await getAccessToken(i, true)
    const locks = await listLocks(i)
    return { ok: true, detail: `Conta TTLock acessível · ${locks.length} fechadura${locks.length === 1 ? '' : 's'}.` }
  } catch (err) {
    if (err instanceof TTLockError && err.errcode === 10007) return { ok: false, error: 'Usuário ou senha TTLock recusados.' }
    if (err instanceof TTLockError && err.errcode === 10001) {
      return { ok: false, error: 'Client ID ou secret TTLock recusados.' }
    }
    return { ok: false, error: err instanceof Error ? err.message : 'Falha ao contatar a TTLock.' }
  }
}
