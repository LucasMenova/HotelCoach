/**
 * Omie — adapter server-only e processamento da fila de sincronização.
 *
 * API: https://developer.omie.com.br (envelope { call, app_key, app_secret, param:[…] })
 *   clientes      https://app.omie.com.br/api/v1/geral/clientes/        UpsertCliente
 *   contareceber  https://app.omie.com.br/api/v1/financas/contareceber/ UpsertContaReceber · LancarRecebimento
 *   categorias    https://app.omie.com.br/api/v1/geral/categorias/      ListarCategorias
 *
 * Credenciais: property_integrations (kind='accounting', provider='omie'),
 * secrets { app_key, app_secret } — nunca chegam ao navegador.
 *
 * Fluxo:
 *   1. omie_sync_enqueue (RPC, owner/manager) monta a fila a partir de folios
 *      fechados, city ledger e pagamentos (migration 125).
 *   2. processOmieQueue: accounting_sync_claim → envia em ordem
 *      cliente → conta a receber → recebimento → accounting_sync_apply.
 *      Idempotência: códigos de integração estáveis + tabela
 *      accounting_external_links; recebimento sincronizado nunca é reenviado.
 *      Retentativa: backoff exponencial no banco (2^n min, até 6 h, 6 tentativas).
 *   3. Dry-run: monta os payloads sem chamar o Omie e sem alterar a fila.
 *
 * Limites da API (consumo redundante/bloqueio por excesso) não estão
 * documentados de forma estável na página pública: tratamos "consumo
 * redundante", 429 e 5xx como transitórios (retentativa).
 */
import 'server-only'
import { getServiceClient } from '@/lib/supabase'
import { getPropertyIntegration } from '@/lib/integrations/credentials.server'
import {
  buildClientePayload,
  buildContaReceberPayload,
  buildRecebimentoPayload,
  integrationCode,
  isAlreadyExistsOmieError,
  isRetryableOmieError,
  omieErrorMessage,
  type OmieCustomerFacts,
  type OmieReceiptFacts,
  type OmieReceivableFacts,
} from './omie-payloads'

const BASE = 'https://app.omie.com.br/api/v1'
const TIMEOUT_MS = 20000

export type OmieCredentials = { appKey: string; appSecret: string }

export type OmieCallResult =
  | { ok: true; status: number; json: Record<string, unknown> }
  | { ok: false; status: number; message: string; retryable: boolean; json: unknown }

export async function omieCall(cred: OmieCredentials, path: string, call: string, param: Record<string, unknown>): Promise<OmieCallResult> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${BASE}/${path.replace(/^\/|\/$/g, '')}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ call, app_key: cred.appKey, app_secret: cred.appSecret, param: [param] }),
      cache: 'no-store',
      signal: ctrl.signal,
    })
    const text = await res.text()
    let json: unknown = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    const j = (json ?? {}) as Record<string, unknown>
    const failed = !res.ok || typeof j.faultstring === 'string' || (j.codigo_status !== undefined && String(j.codigo_status) !== '0')
    if (failed) {
      const message = omieErrorMessage(json, `Omie respondeu HTTP ${res.status}.`)
      return { ok: false, status: res.status, message, retryable: isRetryableOmieError(res.status, message), json }
    }
    return { ok: true, status: res.status, json: j }
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError'
    return { ok: false, status: 0, message: aborted ? 'Tempo esgotado ao contatar o Omie.' : 'Falha de rede ao contatar o Omie.', retryable: true, json: null }
  } finally {
    clearTimeout(timer)
  }
}

type QueueItem = {
  id: string
  entity_type: 'customer' | 'receivable' | 'receipt'
  local_id: string
  payload: Record<string, unknown>
  attempts: number
  depends_on_type: 'customer' | 'receivable' | null
  depends_on_id: string | null
  existing_external_id: string | null
  existing_integration_code: string | null
  dep_external_id: string | null
  dep_integration_code: string | null
}

type Ctx = {
  propertyId: string
  bankAccountId: string | null
  defaultCategory: string | null
  categories: Map<string, string>
}

export type OmieSyncSummary = {
  ok: boolean
  dryRun: boolean
  processed: number
  done: number
  errors: number
  deferred: number
  skipped: number
  message?: string
  preview?: { entity: string; localId: string; call: string; payload: Record<string, unknown> }[]
  failures?: { entity: string; localId: string; message: string }[]
}

async function loadCtx(propertyId: string): Promise<Ctx> {
  const svc = getServiceClient()
  const [{ data: settings }, { data: maps }] = await Promise.all([
    svc.from('accounting_settings').select('omie_bank_account_id, omie_default_category').eq('property_id', propertyId).maybeSingle(),
    svc.from('accounting_mappings').select('source_key, omie_category_code').eq('property_id', propertyId).eq('source_type', 'revenue'),
  ])
  const categories = new Map<string, string>()
  for (const m of (maps ?? []) as { source_key: string; omie_category_code: string | null }[]) {
    if (m.omie_category_code) categories.set(m.source_key, m.omie_category_code)
  }
  return {
    propertyId,
    bankAccountId: (settings?.omie_bank_account_id as string | null) ?? null,
    defaultCategory: (settings?.omie_default_category as string | null) ?? null,
    categories,
  }
}

function categoryFor(ctx: Ctx, key: string | undefined): string | null {
  return (key && ctx.categories.get(key)) || ctx.categories.get('*') || ctx.defaultCategory || null
}

type Planned =
  | { kind: 'call'; path: string; call: string; payload: Record<string, unknown>; code: string }
  | { kind: 'defer'; message: string }
  | { kind: 'skip'; message: string }

/** Monta a chamada de um item. `resolved` = ids obtidos nesta mesma rodada. */
function plan(ctx: Ctx, item: QueueItem, resolved: Map<string, { externalId: string | null; code: string }>): Planned {
  const code = integrationCode(ctx.propertyId, item.entity_type, item.local_id)
  if (item.entity_type === 'customer') {
    return { kind: 'call', path: 'geral/clientes', call: 'UpsertCliente', code, payload: buildClientePayload(item.payload as unknown as OmieCustomerFacts, code) }
  }
  const depKey = `${item.depends_on_type}:${item.depends_on_id}`
  const dep = resolved.get(depKey) ?? (item.dep_external_id || item.dep_integration_code ? { externalId: item.dep_external_id, code: item.dep_integration_code ?? '' } : null)
  if (!dep) return { kind: 'defer', message: 'Aguardando o envio do registro de origem.' }

  if (item.entity_type === 'receivable') {
    const f = item.payload as unknown as OmieReceivableFacts
    const category = categoryFor(ctx, f.category_key)
    if (!category) return { kind: 'skip', message: 'Sem categoria do Omie para esta receita. Configure o de-para em Contabilidade.' }
    return {
      kind: 'call',
      path: 'financas/contareceber',
      call: 'UpsertContaReceber',
      code,
      payload: buildContaReceberPayload(f, {
        code,
        customerOmieId: dep.externalId,
        customerCode: dep.code || integrationCode(ctx.propertyId, 'customer', item.depends_on_id ?? ''),
        categoryCode: category,
        bankAccountId: ctx.bankAccountId,
      }),
    }
  }
  const f = item.payload as unknown as OmieReceiptFacts
  return {
    kind: 'call',
    path: 'financas/contareceber',
    call: 'LancarRecebimento',
    code,
    payload: buildRecebimentoPayload(f, {
      code,
      receivableOmieId: dep.externalId,
      receivableCode: dep.code || integrationCode(ctx.propertyId, 'receivable', item.depends_on_id ?? ''),
      bankAccountId: ctx.bankAccountId,
    }),
  }
}

function externalIdFrom(item: QueueItem, json: Record<string, unknown>): string | null {
  const v =
    item.entity_type === 'customer' ? json.codigo_cliente_omie : item.entity_type === 'receivable' ? json.codigo_lancamento_omie ?? json.codigo_lancamento : json.codigo_baixa
  return v === undefined || v === null ? null : String(v)
}

function redact(payload: Record<string, unknown>): Record<string, unknown> {
  const out = { ...payload }
  if (typeof out.cnpj_cpf === 'string') out.cnpj_cpf = out.cnpj_cpf.replace(/^(\d{3})\d+(\d{2})$/, '$1•••$2')
  if (typeof out.email === 'string') out.email = out.email.replace(/^(.).*(@.*)$/, '$1•••$2')
  return out
}

export async function processOmieQueue(propertyId: string, opts: { dryRun: boolean; limit?: number }): Promise<OmieSyncSummary> {
  const svc = getServiceClient()
  const limit = Math.min(Math.max(opts.limit ?? 60, 1), 200)
  const ctx = await loadCtx(propertyId)
  const summary: OmieSyncSummary = { ok: true, dryRun: opts.dryRun, processed: 0, done: 0, errors: 0, deferred: 0, skipped: 0, failures: [] }

  if (opts.dryRun) {
    const { data } = await svc
      .from('accounting_sync_queue')
      .select('id, entity_type, local_id, payload, attempts, depends_on_type, depends_on_id')
      .eq('property_id', propertyId)
      .eq('provider', 'omie')
      .in('status', ['pending', 'error'])
      .order('created_at', { ascending: true })
      .limit(limit)
    const rank = { customer: 1, receivable: 2, receipt: 3 } as const
    const items = ((data ?? []) as QueueItem[]).sort((a, b) => rank[a.entity_type] - rank[b.entity_type])
    const resolved = new Map<string, { externalId: string | null; code: string }>()
    summary.preview = []
    for (const it of items) {
      const p = plan(ctx, { ...it, existing_external_id: null, existing_integration_code: null, dep_external_id: null, dep_integration_code: null }, resolved)
      summary.processed += 1
      if (p.kind === 'call') {
        resolved.set(`${it.entity_type}:${it.local_id}`, { externalId: null, code: p.code })
        if (summary.preview.length < 25) summary.preview.push({ entity: it.entity_type, localId: it.local_id, call: p.call, payload: redact(p.payload) })
      } else if (p.kind === 'skip') {
        summary.skipped += 1
        summary.failures!.push({ entity: it.entity_type, localId: it.local_id, message: p.message })
      } else summary.deferred += 1
    }
    summary.message = `Simulação: ${summary.preview.length} chamadas montadas, nada enviado ao Omie.`
    return summary
  }

  const integration = await getPropertyIntegration(propertyId, 'accounting')
  const appKey = integration?.secrets?.app_key
  const appSecret = integration?.secrets?.app_secret
  if (!integration || integration.provider !== 'omie' || !appKey || !appSecret || integration.status === 'disconnected') {
    return { ...summary, ok: false, message: 'Conecte o Omie em Integrações (app key e app secret).' }
  }
  const cred = { appKey, appSecret }

  const { data: claimed, error } = await svc.rpc('accounting_sync_claim', { p_property_id: propertyId, p_limit: limit })
  if (error) return { ...summary, ok: false, message: 'Não foi possível ler a fila de sincronização.' }
  const items = (claimed ?? []) as QueueItem[]
  const resolved = new Map<string, { externalId: string | null; code: string }>()

  const apply = (id: string, result: string, extra: { external?: string | null; code?: string | null; error?: string | null; response?: unknown } = {}) =>
    svc.rpc('accounting_sync_apply', {
      p_queue_id: id,
      p_result: result,
      p_external_id: extra.external ?? null,
      p_integration_code: extra.code ?? null,
      p_error: extra.error ?? null,
      p_response: (extra.response ?? null) as never,
    })

  for (const it of items) {
    summary.processed += 1
    const p = plan(ctx, it, resolved)
    if (p.kind === 'defer') {
      summary.deferred += 1
      await apply(it.id, 'deferred', { error: p.message })
      continue
    }
    if (p.kind === 'skip') {
      summary.skipped += 1
      summary.failures!.push({ entity: it.entity_type, localId: it.local_id, message: p.message })
      await apply(it.id, 'error', { error: p.message })
      continue
    }
    const r = await omieCall(cred, p.path, p.call, p.payload)
    if (r.ok) {
      const ext = externalIdFrom(it, r.json)
      resolved.set(`${it.entity_type}:${it.local_id}`, { externalId: ext, code: p.code })
      summary.done += 1
      await apply(it.id, 'done', { external: ext, code: p.code, response: { codigo_status: r.json.codigo_status ?? '0', descricao_status: r.json.descricao_status ?? null } })
    } else if (it.entity_type === 'receipt' && isAlreadyExistsOmieError(r.message)) {
      summary.done += 1
      await apply(it.id, 'done', { code: p.code, response: { note: 'já lançado no Omie', message: r.message } })
    } else {
      summary.errors += 1
      summary.failures!.push({ entity: it.entity_type, localId: it.local_id, message: r.message })
      await apply(it.id, 'error', { error: `Omie: ${r.message}`, response: { status: r.status, retryable: r.retryable } })
      // Limite de consumo: para a rodada e deixa o resto para a próxima.
      if (r.retryable && /consumo|bloquead|limite/i.test(r.message)) {
        summary.message = 'Omie pediu uma pausa (limite de consumo). O restante segue na próxima rodada.'
        await svc
          .from('accounting_sync_queue')
          .update({ status: 'pending', locked_at: null })
          .eq('property_id', propertyId)
          .eq('status', 'processing')
        break
      }
    }
  }

  await svc.rpc('accounting_sync_finish', {
    p_property_id: propertyId,
    p_summary: { dry_run: false, processed: summary.processed, done: summary.done, errors: summary.errors, deferred: summary.deferred, skipped: summary.skipped },
  })
  if (summary.done > 0) {
    await svc.rpc('integration_set_status', { p_property_id: propertyId, p_kind: 'accounting', p_status: 'connected', p_error: null }).then(() => undefined, () => undefined)
  }
  return summary
}

/** Baixa as categorias do Omie (para o de-para na tela). */
export async function pullOmieCategories(propertyId: string): Promise<{ ok: boolean; count: number; message?: string }> {
  const integration = await getPropertyIntegration(propertyId, 'accounting')
  const appKey = integration?.secrets?.app_key
  const appSecret = integration?.secrets?.app_secret
  if (!integration || integration.provider !== 'omie' || !appKey || !appSecret) {
    return { ok: false, count: 0, message: 'Conecte o Omie em Integrações (app key e app secret).' }
  }
  const items: Record<string, unknown>[] = []
  for (let page = 1; page <= 10; page++) {
    const r = await omieCall({ appKey, appSecret }, 'geral/categorias', 'ListarCategorias', { pagina: page, registros_por_pagina: 100 })
    if (!r.ok) return { ok: false, count: items.length, message: `Omie: ${r.message}` }
    const list = Array.isArray(r.json.categoria_cadastro) ? (r.json.categoria_cadastro as Record<string, unknown>[]) : []
    for (const c of list) {
      items.push({
        codigo: c.codigo,
        descricao: c.descricao,
        tipo: c.conta_receita === 'S' ? 'R' : c.conta_despesa === 'S' ? 'D' : null,
        conta_inativa: c.conta_inativa ?? null,
      })
    }
    const total = Number(r.json.total_de_paginas ?? 1)
    if (page >= total) break
  }
  const svc = getServiceClient()
  const { data, error } = await svc.rpc('accounting_store_categories', { p_property_id: propertyId, p_items: items as never })
  if (error) return { ok: false, count: 0, message: 'Categorias recebidas, mas não foi possível gravar.' }
  return { ok: true, count: Number(data ?? items.length) }
}
