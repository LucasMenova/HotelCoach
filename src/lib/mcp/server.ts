/**
 * Servidor MCP (Model Context Protocol) somente-leitura por hotel.
 *
 * Transporte: Streamable HTTP, revisão 2026-07-28 (sem sessão; versão,
 * clientInfo e capabilities vão em `_meta` de cada requisição; cabeçalhos
 * MCP-Protocol-Version, Mcp-Method e Mcp-Name obrigatórios e validados
 * contra o corpo; `server/discover` implementado). Também atende clientes
 * das revisões 2025-03-26 a 2025-11-25 pelo `initialize` (dual-era,
 * sem Mcp-Session-Id: cada POST é independente).
 *
 * Toda a autorização, o rate limit e o registro acontecem no banco
 * (RPC mcp_call, migration 119) — aqui só o protocolo.
 */

export const MODERN_VERSION = '2026-07-28'
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const
export const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS]

const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
const META_CLIENT = 'io.modelcontextprotocol/clientInfo'
const META_SERVER = 'io.modelcontextprotocol/serverInfo'

export const SERVER_INFO = { name: 'mobius-hotel', title: 'Mobius Hotel', version: '1.0.0' }

type Json = Record<string, unknown>

export type McpCallFn = (tool: string, args: Json, client: string | null) => Promise<
  | { ok: true; result: unknown }
  | { ok: false; error: string; message?: string; retry_after?: number }
>

export type McpHttpResult = { status: number; body?: Json; headers?: Record<string, string> }

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }

const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }

export const MCP_TOOLS = [
  {
    name: 'hotel_info',
    title: 'Informações do hotel',
    description:
      'Nome, cidade, categoria, horários de check-in e check-out, políticas, tipos de quarto (capacidade, comodidades, preço a partir de) e o link do motor de reservas direto.',
    inputSchema: { type: 'object', additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'availability',
    title: 'Disponibilidade e preço da estadia',
    description:
      'Disponibilidade e preço total por tipo de quarto para uma estadia (até 30 noites, chegada em até 365 dias), já filtrado pela capacidade. Devolve o link de reserva direta com as datas preenchidas. Valores em BRL.',
    inputSchema: {
      type: 'object',
      properties: {
        check_in: { ...DATE, description: 'Data de chegada AAAA-MM-DD' },
        check_out: { ...DATE, description: 'Data de saída AAAA-MM-DD' },
        adults: { type: 'integer', minimum: 1, maximum: 12, default: 2 },
        children: { type: 'integer', minimum: 0, maximum: 8, default: 0 },
      },
      required: ['check_in', 'check_out'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'rates',
    title: 'Tarifas por dia',
    description: 'Tarifa "a partir de" e disponibilidade por dia e tipo de quarto, em uma janela de até 31 dias. Valores em BRL.',
    inputSchema: {
      type: 'object',
      properties: {
        date_from: { ...DATE, description: 'Início AAAA-MM-DD (padrão: hoje)' },
        date_to: { ...DATE, description: 'Fim AAAA-MM-DD (padrão: início + 13 dias)' },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'booking_link',
    title: 'Link de reserva direta',
    description:
      'Link para o hóspede concluir a reserva no site do hotel (motor direto), com datas, hóspedes e, opcionalmente, o tipo de quarto. A reserva e o pagamento acontecem no site, nunca pelo assistente.',
    inputSchema: {
      type: 'object',
      properties: {
        check_in: { ...DATE, description: 'Data de chegada AAAA-MM-DD' },
        check_out: { ...DATE, description: 'Data de saída AAAA-MM-DD' },
        adults: { type: 'integer', minimum: 1, maximum: 12, default: 2 },
        children: { type: 'integer', minimum: 0, maximum: 8, default: 0 },
        room_type_id: { type: 'string', description: 'id do tipo de quarto (de hotel_info ou availability)' },
      },
      required: ['check_in', 'check_out'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
]

const TOOL_NAMES = new Set(MCP_TOOLS.map((t) => t.name))

const INSTRUCTIONS =
  'Servidor somente-leitura de um hotel boutique brasileiro. Use hotel_info para conhecer o hotel e os quartos, availability para cotar uma estadia e booking_link para entregar ao hóspede o link de reserva direta. Preços em reais (BRL), datas AAAA-MM-DD. Não é possível reservar, cancelar ou pagar por aqui: sempre envie o link.'

function rpcError(id: unknown, code: number, message: string, data?: unknown): Json {
  const err: Json = { code, message }
  if (data !== undefined) err.data = data
  const out: Json = { jsonrpc: '2.0', error: err }
  if (id !== undefined) out.id = id
  return out
}

function rpcResult(id: unknown, result: Json): Json {
  return { jsonrpc: '2.0', id, result }
}

/** Decodifica o formato sentinela `=?base64?…?=` dos cabeçalhos Mcp-Name / Mcp-Param-*. */
export function decodeHeaderValue(v: string | null): string | null {
  if (v === null) return null
  const m = /^=\?base64\?(.*)\?=$/.exec(v)
  if (!m) return v
  try {
    return Buffer.from(m[1], 'base64').toString('utf8')
  } catch {
    return null
  }
}

export async function handleMcp(opts: {
  body: unknown
  header: (name: string) => string | null
  call: McpCallFn
}): Promise<McpHttpResult> {
  const { body, header, call } = opts

  if (Array.isArray(body)) {
    return { status: 400, body: rpcError(undefined, -32600, 'Batch JSON-RPC não é suportado') }
  }
  if (!body || typeof body !== 'object' || (body as Json).jsonrpc !== '2.0' || typeof (body as Json).method !== 'string') {
    return { status: 400, body: rpcError(undefined, -32600, 'Requisição JSON-RPC inválida') }
  }
  const msg = body as Json
  const method = msg.method as string
  const hasId = 'id' in msg && msg.id !== null && msg.id !== undefined
  const id = msg.id

  // Notificações (ex.: notifications/initialized de clientes legados): aceitas.
  if (!hasId) return { status: 202 }

  const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Json
  const meta = (params._meta && typeof params._meta === 'object' ? params._meta : {}) as Json
  const metaVersion = typeof meta[META_VERSION] === 'string' ? (meta[META_VERSION] as string) : null
  const headerVersion = header('mcp-protocol-version')
  const modern = metaVersion !== null && method !== 'initialize'

  let clientName: string | null = null
  const ci = meta[META_CLIENT] as Json | undefined
  if (ci && typeof ci.name === 'string') clientName = ci.name
  if (method === 'initialize') {
    const legacyCi = params.clientInfo as Json | undefined
    if (legacyCi && typeof legacyCi.name === 'string') clientName = legacyCi.name
  }
  if (!clientName) clientName = (header('user-agent') ?? '').slice(0, 60) || null

  if (modern) {
    // Validação de cabeçalhos × corpo (revisão 2026-07-28).
    if (!headerVersion || headerVersion !== metaVersion) {
      return { status: 400, body: rpcError(id, -32020, 'Header mismatch: MCP-Protocol-Version ausente ou diferente de _meta') }
    }
    if (!SUPPORTED_VERSIONS.includes(metaVersion)) {
      return {
        status: 400,
        body: rpcError(id, -32022, 'Unsupported protocol version', { supported: SUPPORTED_VERSIONS, requested: metaVersion }),
      }
    }
    if (header('mcp-method') !== method) {
      return { status: 400, body: rpcError(id, -32020, 'Header mismatch: Mcp-Method ausente ou diferente do corpo') }
    }
    if (method === 'tools/call' || method === 'resources/read' || method === 'prompts/get') {
      const bodyName = (method === 'resources/read' ? params.uri : params.name) as unknown
      const hName = decodeHeaderValue(header('mcp-name'))
      if (typeof bodyName !== 'string' || hName !== bodyName) {
        return { status: 400, body: rpcError(id, -32020, 'Header mismatch: Mcp-Name ausente ou diferente do corpo') }
      }
    }
  } else if (headerVersion && !SUPPORTED_VERSIONS.includes(headerVersion)) {
    return {
      status: 400,
      body: rpcError(id, -32022, 'Unsupported protocol version', { supported: SUPPORTED_VERSIONS, requested: headerVersion }),
    }
  }

  const done = (result: Json): McpHttpResult => ({
    status: 200,
    body: rpcResult(id, modern ? { resultType: 'complete', ...result } : result),
  })

  // Autorização + rate limit (no banco). tools/call autentica na própria chamada.
  const deny = (r: { error: string; retry_after?: number }): McpHttpResult => {
    if (r.error === 'rate_limited') {
      return {
        status: 429,
        headers: { 'Retry-After': String(r.retry_after ?? 60) },
        body: rpcError(id, -32029, 'Limite de requisições atingido. Tente de novo em um minuto.'),
      }
    }
    if (r.error === 'disabled') {
      return { status: 404, body: rpcError(id, -32004, 'Servidor MCP deste hotel não está publicado.') }
    }
    return {
      status: 401,
      headers: { 'WWW-Authenticate': 'Bearer realm="mobius-hotel-mcp"' },
      body: rpcError(id, -32001, 'Chave inválida. Envie Authorization: Bearer <chave do hotel>.'),
    }
  }

  let hotelInstructions: string | null = null
  if (method !== 'tools/call') {
    const known = ['initialize', 'server/discover', 'tools/list', 'ping']
    const auth = await call(known.includes(method) ? method : '__auth', {}, clientName)
    if (!auth.ok) return deny(auth)
    const r = auth.result as { instructions?: unknown } | null
    if (r && typeof r.instructions === 'string' && r.instructions.trim()) hotelInstructions = r.instructions.trim()
  }

  const instructions = hotelInstructions ? `${INSTRUCTIONS}\n\nDo hotel: ${hotelInstructions}` : INSTRUCTIONS

  switch (method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
      const version = (LEGACY_VERSIONS as readonly string[]).includes(requested) ? requested : LEGACY_VERSIONS[0]
      return {
        status: 200,
        body: rpcResult(id, {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions,
        }),
      }
    }
    case 'server/discover':
      return done({
        supportedVersions: SUPPORTED_VERSIONS,
        capabilities: { tools: { listChanged: false } },
        _meta: { [META_SERVER]: SERVER_INFO },
        instructions,
      })
    case 'ping':
      return done({})
    case 'tools/list':
      return done({ tools: MCP_TOOLS })
    case 'tools/call': {
      const name = params.name
      if (typeof name !== 'string' || !TOOL_NAMES.has(name)) {
        return { status: 200, body: rpcError(id, -32602, `Ferramenta desconhecida: ${String(name)}`) }
      }
      const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Json
      const res = await call(name, args, clientName)
      if (!res.ok) {
        if (res.error === 'invalid_arguments') {
          return done({
            content: [{ type: 'text', text: `Argumentos inválidos: ${res.message ?? 'verifique as datas (AAAA-MM-DD)'}` }],
            isError: true,
          })
        }
        return deny(res)
      }
      return done({
        content: [{ type: 'text', text: JSON.stringify(res.result) }],
        structuredContent: res.result as Json,
        isError: false,
      })
    }
    default:
      return { status: 404, body: rpcError(id, -32601, `Method not found: ${method}`) }
  }
}
