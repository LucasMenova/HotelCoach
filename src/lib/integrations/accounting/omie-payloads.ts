/**
 * Omie — montagem dos payloads (puro, testável). O transporte HTTP fica em
 * omie.ts (server-only).
 *
 * Documentação consultada (01/12/2026):
 *   • Envelope JSON: POST https://app.omie.com.br/api/v1/<grupo>/<recurso>/
 *       { "call": "<Método>", "app_key": "...", "app_secret": "...", "param": [ { ... } ] }
 *     https://developer.omie.com.br
 *   • Clientes — UpsertCliente (por codigo_cliente_integracao), campos
 *     razao_social(60), nome_fantasia(100), cnpj_cpf, email, telefone1_ddd/_numero,
 *     endereco(60), cidade, estado ("EX" = exterior), cep; resposta
 *     codigo_cliente_omie, codigo_status ("0" = ok), descricao_status:
 *     https://app.omie.com.br/api/v1/geral/clientes/
 *   • Contas a receber — UpsertContaReceber (por codigo_lancamento_integracao),
 *     codigo_cliente_fornecedor | codigo_cliente_fornecedor_integracao,
 *     data_vencimento, data_previsao, data_emissao, valor_documento,
 *     codigo_categoria, id_conta_corrente, numero_documento, observacao;
 *     LancarRecebimento: codigo_lancamento | codigo_lancamento_integracao,
 *     codigo_baixa_integracao, valor, data, codigo_conta_corrente, observacao;
 *     resposta codigo_baixa, liquidado, codigo_status, descricao_status:
 *     https://app.omie.com.br/api/v1/financas/contareceber/
 *   • Categorias — ListarCategorias { pagina, registros_por_pagina (≤100) }
 *     → categoria_cadastro[{ codigo, descricao, conta_receita, conta_despesa }]:
 *     https://app.omie.com.br/api/v1/geral/categorias/
 * Datas no formato DD/MM/AAAA (padrão da API Omie).
 */

export type OmieCustomerFacts = {
  kind: 'guest' | 'company' | 'consumer'
  name: string
  trade_name?: string
  doc_type?: string
  doc?: string
  email?: string
  phone?: string
  address?: string
  city?: string
  state?: string
  zip?: string
  country?: string
}

export type OmieReceivableFacts = {
  source: 'folio' | 'city_ledger'
  customer_local_id: string
  amount: number
  issue_date: string
  due_date: string
  document?: string
  description?: string
  category_key?: string
  folio_id?: string
  item_id?: string
}

export type OmieReceiptFacts = {
  source: 'folio_payment' | 'city_ledger_payment'
  receivable_local_id: string
  amount: number
  date: string
  method?: string
}

export function omieDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

/** Hash curto estável (FNV-1a 32 bits) para códigos longos. */
function fnv(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36)
}

/**
 * Código de integração idempotente (≤ 60 caracteres no Omie). Prefixo do hotel
 * para não colidir quando vários hotéis usam a mesma conta Omie.
 */
export function integrationCode(propertyId: string, entity: 'customer' | 'receivable' | 'receipt', localId: string): string {
  const prefix = { customer: 'C', receivable: 'R', receipt: 'B' }[entity]
  const raw = `MH${prefix}-${propertyId}-${localId}`.replace(/[^\w:.-]/g, '_')
  return raw.length <= 60 ? raw : `MH${prefix}-${fnv(propertyId)}-${fnv(localId)}-${localId.slice(-30)}`.slice(0, 60)
}

function digits(v: string | null | undefined): string {
  return (v ?? '').replace(/\D/g, '')
}

export function buildClientePayload(facts: OmieCustomerFacts, code: string): Record<string, unknown> {
  const out: Record<string, unknown> = {
    codigo_cliente_integracao: code,
    razao_social: (facts.name || 'Cliente sem nome').slice(0, 60),
    nome_fantasia: (facts.trade_name || facts.name || 'Cliente').slice(0, 100),
  }
  const doc = digits(facts.doc)
  if (doc.length === 11 || doc.length === 14) out.cnpj_cpf = doc
  if (facts.email) out.email = facts.email.slice(0, 500)
  const phone = digits(facts.phone).replace(/^55(?=\d{10,11}$)/, '')
  if (phone.length >= 10 && phone.length <= 11) {
    out.telefone1_ddd = phone.slice(0, 2)
    out.telefone1_numero = phone.slice(2)
  }
  const foreign = facts.country && facts.country.toUpperCase() !== 'BR'
  if (foreign) {
    out.estado = 'EX'
  } else {
    if (facts.address) out.endereco = facts.address.slice(0, 60)
    if (facts.city) out.cidade = facts.city.slice(0, 60)
    if (facts.state && /^[A-Za-z]{2}$/.test(facts.state)) out.estado = facts.state.toUpperCase()
    const cep = digits(facts.zip)
    if (cep.length >= 7) out.cep = cep
  }
  return out
}

export function buildContaReceberPayload(
  facts: OmieReceivableFacts,
  opts: {
    code: string
    customerOmieId?: string | null
    customerCode: string
    categoryCode: string
    bankAccountId?: string | null
  },
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    codigo_lancamento_integracao: opts.code,
    data_emissao: omieDate(facts.issue_date),
    data_vencimento: omieDate(facts.due_date),
    data_previsao: omieDate(facts.due_date),
    valor_documento: Math.round(facts.amount * 100) / 100,
    codigo_categoria: opts.categoryCode,
    numero_documento: (facts.document ?? '').slice(0, 20) || undefined,
    observacao: (facts.description ?? '').slice(0, 500) || undefined,
  }
  if (opts.customerOmieId && /^\d+$/.test(opts.customerOmieId)) out.codigo_cliente_fornecedor = Number(opts.customerOmieId)
  else out.codigo_cliente_fornecedor_integracao = opts.customerCode
  if (opts.bankAccountId && /^\d+$/.test(opts.bankAccountId)) out.id_conta_corrente = Number(opts.bankAccountId)
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined))
}

export function buildRecebimentoPayload(
  facts: OmieReceiptFacts,
  opts: { code: string; receivableOmieId?: string | null; receivableCode: string; bankAccountId?: string | null; methodLabel?: string },
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    codigo_baixa_integracao: opts.code,
    valor: Math.round(facts.amount * 100) / 100,
    data: omieDate(facts.date),
    observacao: `Mobius Hotel · ${opts.methodLabel ?? facts.method ?? 'recebimento'}`.slice(0, 500),
  }
  if (opts.receivableOmieId && /^\d+$/.test(opts.receivableOmieId)) out.codigo_lancamento = Number(opts.receivableOmieId)
  else out.codigo_lancamento_integracao = opts.receivableCode
  if (opts.bankAccountId && /^\d+$/.test(opts.bankAccountId)) out.codigo_conta_corrente = Number(opts.bankAccountId)
  return out
}

/** Mensagem legível de erro do Omie (faultstring/descricao_status). */
export function omieErrorMessage(json: unknown, fallback: string): string {
  if (!json || typeof json !== 'object') return fallback
  const j = json as Record<string, unknown>
  if (typeof j.faultstring === 'string') return j.faultstring.replace(/^ERROR:\s*/i, '').slice(0, 500)
  if (typeof j.descricao_status === 'string' && String(j.codigo_status ?? '0') !== '0') return j.descricao_status.slice(0, 500)
  return fallback
}

/** Erros transitórios: vale tentar de novo mais tarde (limite de consumo, indisponibilidade). */
export function isRetryableOmieError(status: number, message: string): boolean {
  if (status === 0 || status === 429 || status >= 502) return true
  return /consumo redundante|bloquead|limite|tente novamente|timeout|indispon/i.test(message)
}

/** Registro já existente (reenvio idempotente) — trata como sucesso. */
export function isAlreadyExistsOmieError(message: string): boolean {
  return /j[áa] (foi |est[áa] )?(cadastrad|lan[çc]ad|baixad|existe)|already exists/i.test(message)
}
