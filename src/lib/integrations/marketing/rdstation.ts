/**
 * RD Station Marketing — envio de hóspedes com consentimento (LGPD) como
 * contatos/conversões, com segmentos e tags do CRM (migration 112) como tags.
 *
 * Documentação (consultada em 01/12/2026):
 *   - Índice: https://developers.rdstation.com/llms.txt
 *   - Conversão via API Key: https://developers.rdstation.com/reference/conversao
 *       POST https://api.rd.services/platform/conversions?api_key=<chave>
 *       body { event_type: "CONVERSION", event_family: "CDP", payload: {
 *         conversion_identifier, email|phone, name, mobile_phone, city, country,
 *         tags[], available_for_mailing, legal_bases[{category:"communications",
 *         type:"consent", status:"granted"|"declined"}] } }
 *   - Evento de conversão (OAuth): https://developers.rdstation.com/reference/evento-de-conversão-padrão
 *       POST https://api.rd.services/platform/events?event_type=conversion  (Bearer)
 *   - Atualizar contato: https://developers.rdstation.com/reference/patch_platform-contacts-identifier-value-1
 *       PATCH https://api.rd.services/platform/contacts/email:<email>  (Bearer)
 *   - Renovar token: https://developers.rdstation.com/recipes/como-utilizar-o-refresh_token-para-atualizar-o-access_token-autenticação-rd-station-marketing
 *       POST https://api.rd.services/auth/token  (grant_type=refresh_token)
 *
 * Credenciais (property_integrations, kind 'marketing', provider 'rd_station'):
 *   secrets.api_key                         — chave de API (modo simples, só conversões)
 *   ou secrets.client_id + client_secret + refresh_token — app OAuth (contatos + conversões)
 *   config.conversion_identifier            — nome da conversão (padrão "mobius-hotel-hospede")
 *   config.tag_prefix                       — prefixo das tags (padrão "mobius-")
 *
 * LGPD: só vai quem marketing_sync_candidates (123) devolve — mesma regra de
 * crm_segment_audience (112): e-mail válido + consentimento de marketing por
 * e-mail vigente, nunca anonimizados. Quem perdeu o consentimento depois de
 * enviado recebe a revogação da base legal (status "declined",
 * available_for_mailing false). Nenhum CPF, documento ou nascimento é enviado.
 *
 * SOMENTE servidor.
 */
import 'server-only'
import { getServiceClient } from '@/lib/supabase'
import type { PropertyIntegration } from '../credentials.server'
import type { IntegrationKind } from '../registry'

export const RD_API = 'https://api.rd.services'
export const RD_KIND = 'marketing' as IntegrationKind
export const RD_PROVIDER = 'rd_station'

const TIMEOUT_MS = 10000
const CONCURRENCY = 3

export type RdHealth = { ok: true; detail?: string } | { ok: false; error: string } | { ok: 'manual'; detail: string }

type Candidate = {
  guest_id: string
  name: string | null
  email: string
  phone: string | null
  city: string | null
  country: string | null
  segment: string | null
  tags: string[] | null
  tier: string | null
  hash: string
}

type Candidates = {
  ok: boolean
  eligible: number
  excluded_no_consent: number
  pending: Candidate[]
  revoked: Array<{ guest_id: string; email: string }>
}

export type SyncResult = {
  ok: boolean
  error?: string
  eligible: number
  excludedNoConsent: number
  sent: number
  revoked: number
  failed: number
  errors: Array<{ guestId: string; error: string }>
}

// ─── HTTP ────────────────────────────────────────────────────────────

async function http(url: string, init: RequestInit): Promise<{ status: number; body: string }> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store' })
    return { status: res.status, body: (await res.text()).slice(0, 500) }
  } finally {
    clearTimeout(t)
  }
}

function mode(i: PropertyIntegration): 'api_key' | 'oauth' | null {
  if (i.secrets.client_id && i.secrets.client_secret && i.secrets.refresh_token) return 'oauth'
  if (i.secrets.api_key) return 'api_key'
  return null
}

async function accessToken(i: PropertyIntegration): Promise<string> {
  const r = await http(`${RD_API}/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: i.secrets.client_id,
      client_secret: i.secrets.client_secret,
      refresh_token: i.secrets.refresh_token,
      grant_type: 'refresh_token',
    }),
  })
  if (r.status === 401 || r.status === 403 || r.status === 400) throw new Error('Credenciais OAuth recusadas pelo RD Station.')
  if (r.status < 200 || r.status >= 300) throw new Error(`RD Station respondeu HTTP ${r.status} ao renovar o token.`)
  const token = (JSON.parse(r.body) as { access_token?: string }).access_token
  if (!token) throw new Error('RD Station não devolveu access_token.')
  return token
}

// ─── Payload ─────────────────────────────────────────────────────────

export function slugTag(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

export function buildTags(c: Pick<Candidate, 'segment' | 'tags' | 'tier'>, prefix = 'mobius-'): string[] {
  const out = new Set<string>([`${prefix}hospede`])
  if (c.segment) out.add(`${prefix}segmento-${slugTag(c.segment)}`)
  for (const t of c.tags ?? []) if (t && t !== 'opt_in') out.add(`${prefix}${slugTag(t)}`)
  if (c.tier) out.add(`${prefix}nivel-${slugTag(c.tier)}`)
  return Array.from(out).filter((t) => t.length > prefix.length)
}

function phoneE164(p: string | null): string | undefined {
  if (!p) return undefined
  const d = p.replace(/\D/g, '')
  if (d.length < 10) return undefined
  return p.trim().startsWith('+') ? `+${d}` : d.length <= 11 ? `+55${d}` : `+${d}`
}

export function conversionPayload(c: Candidate, i: PropertyIntegration) {
  const prefix = String(i.config.tag_prefix ?? 'mobius-')
  return {
    event_type: 'CONVERSION',
    event_family: 'CDP',
    payload: {
      conversion_identifier: String(i.config.conversion_identifier || 'mobius-hotel-hospede'),
      email: c.email,
      name: c.name ?? undefined,
      mobile_phone: phoneE164(c.phone),
      city: c.city ?? undefined,
      country: c.country ?? undefined,
      tags: buildTags(c, prefix),
      available_for_mailing: true,
      legal_bases: [{ category: 'communications', type: 'consent', status: 'granted' }],
    },
  }
}

function revokePayload(email: string, i: PropertyIntegration) {
  return {
    event_type: 'CONVERSION',
    event_family: 'CDP',
    payload: {
      conversion_identifier: `${String(i.config.conversion_identifier || 'mobius-hotel-hospede')}-revogado`,
      email,
      available_for_mailing: false,
      legal_bases: [{ category: 'communications', type: 'consent', status: 'declined' }],
    },
  }
}

function errorFrom(r: { status: number; body: string }): string {
  if (r.status === 401 || r.status === 403) return 'Credenciais recusadas pelo RD Station.'
  if (r.status === 429) return 'Limite de requisições do RD Station. Tente de novo mais tarde.'
  try {
    const j = JSON.parse(r.body) as { errors?: Array<{ error_message?: string }> | Record<string, unknown> }
    const first = Array.isArray(j.errors) ? j.errors[0]?.error_message : undefined
    if (first) return `RD Station: ${first}`.slice(0, 200)
  } catch {
    /* corpo não-JSON */
  }
  return `RD Station respondeu HTTP ${r.status}.`
}

async function sendConversion(i: PropertyIntegration, token: string | null, body: unknown) {
  if (token) {
    return http(`${RD_API}/platform/events?event_type=conversion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
  }
  return http(`${RD_API}/platform/conversions?api_key=${encodeURIComponent(i.secrets.api_key ?? '')}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function sendRevocation(i: PropertyIntegration, token: string | null, email: string) {
  if (token) {
    return http(`${RD_API}/platform/contacts/email:${encodeURIComponent(email)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        legal_bases: [{ category: 'communications', type: 'consent', status: 'declined' }],
      }),
    })
  }
  return sendConversion(i, null, revokePayload(email, i))
}

async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>) {
  let idx = 0
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (idx < items.length) {
      const item = items[idx++]
      await fn(item)
    }
  })
  await Promise.all(workers)
}

// ─── Leitura da integração ───────────────────────────────────────────

/** Lê a integração RD Station do hotel (service role; segredos só no servidor). */
export async function getRdStationIntegration(propertyId: string): Promise<PropertyIntegration | null> {
  const svc = getServiceClient()
  const { data, error } = await svc
    .from('property_integrations')
    .select('property_id, kind, provider, mode, status, config, secrets')
    .eq('property_id', propertyId)
    .eq('kind', RD_KIND)
    .maybeSingle()
  if (error || !data || data.provider !== RD_PROVIDER) return null
  return {
    propertyId: data.property_id,
    kind: data.kind,
    provider: data.provider,
    mode: data.mode,
    status: data.status,
    config: (data.config ?? {}) as Record<string, unknown>,
    secrets: (data.secrets ?? {}) as Record<string, string>,
  }
}

/** Hotéis com RD Station conectado (para o cron). */
export async function listRdStationProperties(): Promise<string[]> {
  const svc = getServiceClient()
  const { data } = await svc
    .from('property_integrations')
    .select('property_id, status')
    .eq('kind', RD_KIND)
    .eq('provider', RD_PROVIDER)
    .in('status', ['connected', 'pending'])
  return (data ?? []).map((r: { property_id: string }) => r.property_id)
}

// ─── Teste de conexão (para health.server.ts) ────────────────────────

/**
 * Chamada barata e sem efeito colateral:
 *   OAuth  → renova o token e consulta um contato inexistente (404 = ok).
 *   API key → envia conversão vazia: 400 (validação) prova que a chave foi
 *             aceita; 401/403 = chave recusada. Nada é criado.
 */
export async function checkRdStation(i: PropertyIntegration): Promise<RdHealth> {
  const m = mode(i)
  if (!m) return { ok: false, error: 'Informe a chave de API ou o client_id, client_secret e refresh_token.' }
  try {
    if (m === 'oauth') {
      const token = await accessToken(i)
      const r = await http(`${RD_API}/platform/contacts/email:${encodeURIComponent('healthcheck@mobius-hotel.invalid')}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (r.status === 404 || (r.status >= 200 && r.status < 300)) return { ok: true, detail: 'Conta RD Station acessível (OAuth).' }
      return { ok: false, error: errorFrom(r) }
    }
    const r = await sendConversion(i, null, { event_type: 'CONVERSION', event_family: 'CDP', payload: {} })
    if (r.status === 400 || r.status === 422) return { ok: true, detail: 'Chave de API do RD Station aceita.' }
    if (r.status === 401 || r.status === 403) return { ok: false, error: 'Chave de API recusada pelo RD Station.' }
    return { ok: false, error: errorFrom(r) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Falha ao contatar o RD Station.' }
  }
}

// ─── Sincronização ───────────────────────────────────────────────────

export async function syncRdStation(propertyId: string, opts: { limit?: number } = {}): Promise<SyncResult> {
  const empty: SyncResult = { ok: false, eligible: 0, excludedNoConsent: 0, sent: 0, revoked: 0, failed: 0, errors: [] }
  const svc = getServiceClient()
  const integration = await getRdStationIntegration(propertyId)
  if (!integration || integration.status === 'disconnected') return { ...empty, error: 'not_configured' }
  if (!mode(integration)) return { ...empty, error: 'missing_credentials' }

  const { data, error } = await svc.rpc('marketing_sync_candidates', {
    p_property_id: propertyId,
    p_provider: RD_PROVIDER,
    p_limit: Math.min(Math.max(opts.limit ?? 300, 1), 2000),
  })
  const cands = data as Candidates | null
  if (error || !cands?.ok) return { ...empty, error: 'candidates_failed' }

  let token: string | null = null
  if (mode(integration) === 'oauth') {
    try {
      token = await accessToken(integration)
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'oauth_failed'
      await svc.rpc('integration_set_status', { p_property_id: propertyId, p_kind: RD_KIND, p_status: 'error', p_error: msg })
      return { ...empty, eligible: cands.eligible, excludedNoConsent: cands.excluded_no_consent, error: msg }
    }
  }

  const results: Array<{ guest_id: string; status: 'synced' | 'revoked' | 'error'; hash?: string; error?: string }> = []
  let authFailed = false

  await pool(cands.pending, CONCURRENCY, async (c) => {
    if (authFailed) return
    const r = await sendConversion(integration, token, conversionPayload(c, integration))
    if (r.status >= 200 && r.status < 300) results.push({ guest_id: c.guest_id, status: 'synced', hash: c.hash })
    else {
      if (r.status === 401 || r.status === 403) authFailed = true
      results.push({ guest_id: c.guest_id, status: 'error', error: errorFrom(r) })
    }
  })

  await pool(cands.revoked, CONCURRENCY, async (c) => {
    if (authFailed) return
    const r = await sendRevocation(integration, token, c.email)
    // 404: o contato já não existe no RD — nada a revogar.
    if ((r.status >= 200 && r.status < 300) || r.status === 404) results.push({ guest_id: c.guest_id, status: 'revoked' })
    else results.push({ guest_id: c.guest_id, status: 'error', error: errorFrom(r) })
  })

  if (results.length > 0) {
    await svc.rpc('marketing_sync_record', { p_property_id: propertyId, p_provider: RD_PROVIDER, p_results: results })
  }

  const failed = results.filter((r) => r.status === 'error')
  if (authFailed) {
    await svc.rpc('integration_set_status', {
      p_property_id: propertyId, p_kind: RD_KIND, p_status: 'error', p_error: 'Credenciais recusadas pelo RD Station.',
    })
  } else if (results.length > 0 && failed.length < results.length) {
    await svc.rpc('integration_set_status', { p_property_id: propertyId, p_kind: RD_KIND, p_status: 'connected', p_error: null })
  }

  return {
    ok: !authFailed,
    error: authFailed ? 'auth_failed' : undefined,
    eligible: cands.eligible,
    excludedNoConsent: cands.excluded_no_consent,
    sent: results.filter((r) => r.status === 'synced').length,
    revoked: results.filter((r) => r.status === 'revoked').length,
    failed: failed.length,
    errors: failed.slice(0, 10).map((r) => ({ guestId: r.guest_id, error: r.error ?? 'erro' })),
  }
}
