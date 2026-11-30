// Servidor MCP somente-leitura por hotel — POST /api/mcp/{propertyId}
//
// Para assistentes de IA (Claude, ChatGPT, Gemini…) consultarem
// disponibilidade, tarifas, informações do hotel e o link de reserva
// direta. Protocolo em src/lib/mcp/server.ts (Streamable HTTP 2026-07-28 +
// compatibilidade com initialize das revisões 2025-xx).
//
// Chave do hotel: Authorization: Bearer <chave> (preferível) ou
// X-Mobius-Key, ou ?key= para clientes que só aceitam URL.
// Autorização, rate limit por minuto e registro: RPC mcp_call no banco,
// chamada com a chave publishable (anon) — sem service role aqui.
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { appUrl } from '@/lib/appUrl'
import { handleMcp, type McpCallFn } from '@/lib/mcp/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MCP_HEADERS =
  'Content-Type, Accept, Authorization, X-Mobius-Key, MCP-Protocol-Version, Mcp-Method, Mcp-Name'

function allowedOrigins(): Set<string> {
  const set = new Set<string>()
  try {
    set.add(new URL(appUrl()).origin)
  } catch {
    /* appUrl inválida: só a lista explícita */
  }
  for (const o of (process.env.MCP_ALLOWED_ORIGINS ?? '').split(',')) {
    const t = o.trim()
    if (t) set.add(t.replace(/\/+$/, ''))
  }
  return set
}

/** Origin presente e fora da lista → 403 (proteção contra DNS rebinding). */
function originCheck(req: NextRequest): { ok: boolean; origin: string | null } {
  const origin = req.headers.get('origin')
  if (!origin) return { ok: true, origin: null }
  return { ok: allowedOrigins().has(origin), origin }
}

function cors(origin: string | null): Record<string, string> {
  return origin
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers': MCP_HEADERS,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Expose-Headers': 'Retry-After, WWW-Authenticate',
        Vary: 'Origin',
      }
    : {}
}

function extractKey(req: NextRequest): string | null {
  const auth = req.headers.get('authorization')
  if (auth && /^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, '').trim().slice(0, 200) || null
  const x = req.headers.get('x-mobius-key')
  if (x) return x.trim().slice(0, 200)
  const q = req.nextUrl.searchParams.get('key')
  return q ? q.trim().slice(0, 200) : null
}

export async function POST(req: NextRequest, { params }: { params: { propertyId: string } }) {
  const oc = originCheck(req)
  if (!oc.ok) {
    return NextResponse.json({ jsonrpc: '2.0', error: { code: -32003, message: 'Origin não permitida' } }, { status: 403 })
  }
  const propertyId = String(params.propertyId ?? '').slice(0, 80)

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(
      { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' } },
      { status: 400, headers: cors(oc.origin) },
    )
  }

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const key = extractKey(req)

  const call: McpCallFn = async (tool, args, client) => {
    const { data, error } = await supabase.rpc('mcp_call', {
      p_property_id: propertyId,
      p_key: key,
      p_tool: tool,
      p_args: args,
      p_client: client,
      p_app_url: appUrl(),
    })
    if (error || !data) return { ok: false, error: 'unavailable' }
    const res = data as { ok: boolean; result?: unknown; error?: string; message?: string; retry_after?: number }
    if (!res.ok) return { ok: false, error: res.error ?? 'error', message: res.message, retry_after: res.retry_after }
    return { ok: true, result: res.result }
  }

  const out = await handleMcp({ body, header: (n) => req.headers.get(n), call })
  const headers = { ...cors(oc.origin), ...(out.headers ?? {}) }
  if (!out.body) return new NextResponse(null, { status: out.status, headers })
  return NextResponse.json(out.body, { status: out.status, headers })
}

export async function OPTIONS(req: NextRequest) {
  const oc = originCheck(req)
  if (!oc.ok) return new NextResponse(null, { status: 403 })
  return new NextResponse(null, { status: 204, headers: cors(oc.origin) })
}

// Revisão 2026-07-28: sem stream GET e sem sessões (DELETE).
function methodNotAllowed() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST, OPTIONS' } })
}
export const GET = methodNotAllowed
export const DELETE = methodNotAllowed
