/**
 * Adapter de rate shopping (comp set). SOMENTE servidor.
 *
 * Hoje o catálogo (registry.ts, kind `rate_shopping`) tem só o provedor
 * `manual`: a equipe registra as tarifas na tela ou importa CSV. Este
 * módulo deixa pronta a ligação com um provedor externo:
 *
 *   1. Registre o provedor no catálogo (ex.: id 'http_json', config
 *      `endpoint`, segredo `api_key`).
 *   2. O cron /api/cron/revenue-daily chama `fetchProviderRates()` e grava
 *      o resultado pela mesma rotina da importação CSV
 *      (_rev_comp_rates_import, source = 'provider').
 *
 * Contrato do provedor `http_json`: GET {endpoint}?from=AAAA-MM-DD&to=AAAA-MM-DD
 * com Authorization: Bearer {api_key}, resposta
 *   { rates: [{ competitor, stay_date, price, channel?, sold_out?, room_category? }] }
 * onde `competitor` é o nome cadastrado no comp set ou o `external_ref`.
 */
import 'server-only'
import type { PropertyIntegration } from '@/lib/integrations/credentials.server'

export type ProviderRateRow = {
  competitor: string
  stay_date: string
  price?: number | string | null
  channel?: string
  sold_out?: boolean | string
  room_category?: string
}

export interface RateShoppingAdapter {
  id: string
  /** Coleta automática? (manual = não). */
  automatic: boolean
  fetchRates(integration: PropertyIntegration, from: string, to: string): Promise<ProviderRateRow[]>
}

const manualAdapter: RateShoppingAdapter = {
  id: 'manual',
  automatic: false,
  async fetchRates() {
    return []
  },
}

const httpJsonAdapter: RateShoppingAdapter = {
  id: 'http_json',
  automatic: true,
  async fetchRates(integration, from, to) {
    const endpoint = String(integration.config.endpoint ?? '')
    const apiKey = integration.secrets.api_key
    if (!/^https:\/\//.test(endpoint) || !apiKey) throw new Error('Provedor sem endpoint HTTPS ou sem api_key')
    const url = new URL(endpoint)
    url.searchParams.set('from', from)
    url.searchParams.set('to', to)
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 20_000)
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        signal: ctrl.signal,
        cache: 'no-store',
      })
      if (!res.ok) throw new Error(`Provedor respondeu ${res.status}`)
      const json = (await res.json()) as { rates?: unknown }
      const rows = Array.isArray(json.rates) ? json.rates : []
      return rows
        .filter((r): r is ProviderRateRow => !!r && typeof r === 'object' && typeof (r as ProviderRateRow).competitor === 'string')
        .slice(0, 3000)
    } finally {
      clearTimeout(timer)
    }
  },
}

const ADAPTERS: Record<string, RateShoppingAdapter> = {
  manual: manualAdapter,
  http_json: httpJsonAdapter,
}

export function getRateShoppingAdapter(provider: string): RateShoppingAdapter | null {
  return ADAPTERS[provider] ?? null
}

export async function fetchProviderRates(
  integration: PropertyIntegration,
  from: string,
  to: string,
): Promise<{ rows: ProviderRateRow[]; adapter: string } | null> {
  const adapter = getRateShoppingAdapter(integration.provider)
  if (!adapter || !adapter.automatic) return null
  return { rows: await adapter.fetchRates(integration, from, to), adapter: adapter.id }
}
