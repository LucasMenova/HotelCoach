import { describe, it, expect, vi } from 'vitest'
import { handleMcp, MODERN_VERSION, decodeHeaderValue, type McpCallFn } from '@/lib/mcp/server'
import { parseCsv, normalizePrice, normalizeDate } from '@/lib/revenue/csv'

const META = {
  'io.modelcontextprotocol/protocolVersion': MODERN_VERSION,
  'io.modelcontextprotocol/clientInfo': { name: 'TestClient', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': {},
}

function headers(h: Record<string, string>) {
  const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]))
  return (n: string) => lower[n.toLowerCase()] ?? null
}

const okCall: McpCallFn = vi.fn(async (tool) =>
  tool === 'availability'
    ? { ok: true as const, result: { opcoes: [{ nome: 'Standard', total: 840 }] } }
    : { ok: true as const, result: { authorized: true, instructions: 'Café incluso.' } },
)

describe('MCP · revisão 2026-07-28', () => {
  it('tools/list moderno com cabeçalhos válidos', async () => {
    const out = await handleMcp({
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } },
      header: headers({ 'MCP-Protocol-Version': MODERN_VERSION, 'Mcp-Method': 'tools/list' }),
      call: okCall,
    })
    expect(out.status).toBe(200)
    const result = (out.body as { result: { resultType: string; tools: { name: string }[] } }).result
    expect(result.resultType).toBe('complete')
    expect(result.tools.map((t) => t.name)).toEqual(['hotel_info', 'availability', 'rates', 'booking_link'])
  })

  it('rejeita Mcp-Name divergente com HeaderMismatch (-32020)', async () => {
    const out = await handleMcp({
      body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'availability', arguments: {}, _meta: META } },
      header: headers({ 'MCP-Protocol-Version': MODERN_VERSION, 'Mcp-Method': 'tools/call', 'Mcp-Name': 'rates' }),
      call: okCall,
    })
    expect(out.status).toBe(400)
    expect((out.body as { error: { code: number } }).error.code).toBe(-32020)
  })

  it('aceita Mcp-Name em base64 e devolve structuredContent', async () => {
    const encoded = `=?base64?${Buffer.from('availability').toString('base64')}?=`
    expect(decodeHeaderValue(encoded)).toBe('availability')
    const out = await handleMcp({
      body: {
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'availability', arguments: { check_in: '2026-12-10', check_out: '2026-12-12' }, _meta: META },
      },
      header: headers({ 'MCP-Protocol-Version': MODERN_VERSION, 'Mcp-Method': 'tools/call', 'Mcp-Name': encoded }),
      call: okCall,
    })
    expect(out.status).toBe(200)
    const result = (out.body as { result: { isError: boolean; structuredContent: unknown } }).result
    expect(result.isError).toBe(false)
    expect(result.structuredContent).toEqual({ opcoes: [{ nome: 'Standard', total: 840 }] })
  })

  it('versão desconhecida → UnsupportedProtocolVersionError (-32022) com supported', async () => {
    const out = await handleMcp({
      body: { jsonrpc: '2.0', id: 4, method: 'ping', params: { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } } },
      header: headers({ 'MCP-Protocol-Version': '1900-01-01', 'Mcp-Method': 'ping' }),
      call: okCall,
    })
    expect(out.status).toBe(400)
    const err = (out.body as { error: { code: number; data: { supported: string[] } } }).error
    expect(err.code).toBe(-32022)
    expect(err.data.supported).toContain(MODERN_VERSION)
  })

  it('server/discover inclui instruções do hotel', async () => {
    const out = await handleMcp({
      body: { jsonrpc: '2.0', id: 5, method: 'server/discover', params: { _meta: META } },
      header: headers({ 'MCP-Protocol-Version': MODERN_VERSION, 'Mcp-Method': 'server/discover' }),
      call: okCall,
    })
    const result = (out.body as { result: { supportedVersions: string[]; instructions: string } }).result
    expect(result.supportedVersions[0]).toBe(MODERN_VERSION)
    expect(result.instructions).toContain('Café incluso.')
  })

  it('chave inválida → 401 e limite → 429 com Retry-After', async () => {
    const denied: McpCallFn = async () => ({ ok: false, error: 'unauthorized' })
    const limited: McpCallFn = async () => ({ ok: false, error: 'rate_limited', retry_after: 60 })
    const base = {
      body: { jsonrpc: '2.0', id: 6, method: 'tools/list', params: { _meta: META } },
      header: headers({ 'MCP-Protocol-Version': MODERN_VERSION, 'Mcp-Method': 'tools/list' }),
    }
    expect((await handleMcp({ ...base, call: denied })).status).toBe(401)
    const rl = await handleMcp({ ...base, call: limited })
    expect(rl.status).toBe(429)
    expect(rl.headers?.['Retry-After']).toBe('60')
  })
})

describe('MCP · compatibilidade legada (initialize)', () => {
  it('initialize 2025-06-18 responde com a mesma versão e sem sessão', async () => {
    const out = await handleMcp({
      body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'Old' }, capabilities: {} } },
      header: headers({}),
      call: okCall,
    })
    expect(out.status).toBe(200)
    expect((out.body as { result: { protocolVersion: string } }).result.protocolVersion).toBe('2025-06-18')
    expect(out.headers?.['Mcp-Session-Id']).toBeUndefined()
  })

  it('notificação → 202 sem corpo', async () => {
    const out = await handleMcp({ body: { jsonrpc: '2.0', method: 'notifications/initialized' }, header: headers({}), call: okCall })
    expect(out.status).toBe(202)
    expect(out.body).toBeUndefined()
  })
})

describe('CSV de tarifas', () => {
  it('lê ponto e vírgula, aliases PT-BR, data BR e preço com vírgula', () => {
    const { rows, columns, error } = parseCsv('concorrente;data;preço;canal\n"Casa Jardins";05/12/2026;1.489,50;booking\n')
    expect(error).toBeUndefined()
    expect(columns).toEqual(['competitor', 'stay_date', 'price', 'channel'])
    expect(rows[0]).toEqual({ competitor: 'Casa Jardins', stay_date: '2026-12-05', price: '1489.50', channel: 'booking' })
  })

  it('normaliza valores soltos', () => {
    expect(normalizePrice('R$ 489,00')).toBe('489.00')
    expect(normalizePrice('489.90')).toBe('489.90')
    expect(normalizeDate('2026-12-05')).toBe('2026-12-05')
  })
})
