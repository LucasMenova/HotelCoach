/**
 * Teste de conexão por provedor. Cada função faz uma chamada barata e
 * somente-leitura à API do provedor com as credenciais do hotel.
 * Provedores sem teste automático retornam `manual`.
 */
import 'server-only'
import type { PropertyIntegration } from './credentials.server'
import { checkLocksIntegration } from './locks/server'
import { checkRdStation } from './marketing/rdstation'

export type HealthResult =
  | { ok: true; detail?: string }
  | { ok: false; error: string }
  | { ok: 'manual'; detail: string }

const TIMEOUT_MS = 8000

async function probe(url: string, init: RequestInit): Promise<{ status: number; body: string }> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store' })
    const body = await res.text()
    return { status: res.status, body: body.slice(0, 300) }
  } finally {
    clearTimeout(t)
  }
}

function statusResult(status: number, okDetail: string): HealthResult {
  if (status >= 200 && status < 300) return { ok: true, detail: okDetail }
  if (status === 401 || status === 403) return { ok: false, error: 'Credenciais recusadas pelo provedor.' }
  return { ok: false, error: `Provedor respondeu HTTP ${status}.` }
}

type Check = (i: PropertyIntegration) => Promise<HealthResult>

const CHECKS: Record<string, Check> = {
  async asaas(i) {
    const base = i.mode === 'live' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3'
    const r = await probe(`${base}/myAccount`, { headers: { access_token: i.secrets.api_key ?? '' } })
    return statusResult(r.status, 'Conta Asaas acessível.')
  },
  async mercado_pago(i) {
    const r = await probe('https://api.mercadopago.com/users/me', {
      headers: { Authorization: `Bearer ${i.secrets.access_token ?? ''}` },
    })
    return statusResult(r.status, 'Conta Mercado Pago acessível.')
  },
  async pagarme(i) {
    const auth = Buffer.from(`${i.secrets.secret_key ?? ''}:`).toString('base64')
    const r = await probe('https://api.pagar.me/core/v5/customers?size=1', {
      headers: { Authorization: `Basic ${auth}` },
    })
    return statusResult(r.status, 'Conta Pagar.me acessível.')
  },
  async focus_nfe(i) {
    const base = i.mode === 'live' ? 'https://api.focusnfe.com.br' : 'https://homologacao.focusnfe.com.br'
    const auth = Buffer.from(`${i.secrets.token ?? ''}:`).toString('base64')
    // Consulta de NFS-e inexistente: 404 com token válido, 401/403 com inválido.
    const r = await probe(`${base}/v2/nfse/mobius-healthcheck`, { headers: { Authorization: `Basic ${auth}` } })
    if (r.status === 404) return { ok: true, detail: 'Token Focus NFe aceito.' }
    return statusResult(r.status, 'Token Focus NFe aceito.')
  },
  async plugnotas(i) {
    const r = await probe('https://api.plugnotas.com.br/empresa', {
      headers: { 'x-api-key': i.secrets.api_key ?? '' },
    })
    return statusResult(r.status, 'Chave PlugNotas aceita.')
  },
  async meta_cloud(i) {
    const id = String(i.config.phone_number_id ?? '')
    if (!id) return { ok: false, error: 'Informe o Phone number ID.' }
    const r = await probe(`https://graph.facebook.com/v21.0/${encodeURIComponent(id)}?fields=display_phone_number`, {
      headers: { Authorization: `Bearer ${i.secrets.access_token ?? ''}` },
    })
    return statusResult(r.status, 'Número WhatsApp acessível.')
  },
  async resend(i) {
    const r = await probe('https://api.resend.com/domains', {
      headers: { Authorization: `Bearer ${i.secrets.api_key ?? ''}` },
    })
    return statusResult(r.status, 'Conta Resend acessível.')
  },
  async zenvia(i) {
    const r = await probe('https://api.zenvia.com/v2/channels/sms/senders', {
      headers: { 'X-API-TOKEN': i.secrets.api_token ?? '' },
    })
    return statusResult(r.status, 'Conta Zenvia acessível.')
  },
  async anthropic(i) {
    const r = await probe('https://api.anthropic.com/v1/models?limit=1', {
      headers: { 'x-api-key': i.secrets.api_key ?? '', 'anthropic-version': '2023-06-01' },
    })
    return statusResult(r.status, 'Chave Anthropic aceita.')
  },
  ttlock: (i) => checkLocksIntegration(i),
  rd_station: checkRdStation,
  async channex(i) {
    const pid = String(i.config.property_id ?? '')
    if (!pid) return { ok: false, error: 'Informe o Property ID do Channex.' }
    const fromConfig = typeof i.config.api_base_url === 'string' ? i.config.api_base_url : ''
    const base = (fromConfig || process.env.CHANNEX_BASE_URL || (i.mode === 'live' ? 'https://app.channex.io/api/v1' : 'https://staging.channex.io/api/v1')).replace(/\/+$/, '')
    const r = await probe(`${base}/properties/${encodeURIComponent(pid)}`, {
      headers: { 'user-api-key': i.secrets.api_key || process.env.CHANNEX_API_KEY || '' },
    })
    if (r.status === 404) return { ok: false, error: 'Propriedade não encontrada no Channex.' }
    return statusResult(r.status, 'Propriedade Channex acessível.')
  },
  async omie(i) {
    const r = await probe('https://app.omie.com.br/api/v1/geral/categorias/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        call: 'ListarCategorias',
        app_key: i.secrets.app_key ?? '',
        app_secret: i.secrets.app_secret ?? '',
        param: [{ pagina: 1, registros_por_pagina: 1 }],
      }),
    })
    return statusResult(r.status, 'Conta Omie acessível.')
  },
}

export async function checkIntegration(i: PropertyIntegration): Promise<HealthResult> {
  const check = CHECKS[i.provider]
  if (!check) return { ok: 'manual', detail: 'Este provedor é verificado no primeiro uso real.' }
  try {
    return await check(i)
  } catch (err) {
    const msg = err instanceof Error && err.name === 'AbortError' ? 'Tempo esgotado ao contatar o provedor.' : 'Falha de rede ao contatar o provedor.'
    return { ok: false, error: msg }
  }
}
