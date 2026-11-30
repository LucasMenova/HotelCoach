// CORS com allowlist de origem + respostas de erro sem detalhe interno.
//
// Origens permitidas: CORS_ALLOWED_ORIGINS (lista separada por vírgula) mais
// NEXT_PUBLIC_DOMUS_URL / APP_URL / ADMIN_URL, se definidas nos secrets da
// função. Sem nenhuma configurada, mantém '*' (compatibilidade) e avisa no
// log — configure antes de produção (SECURITY-AUDIT-2026-06-07 #6).

declare const Deno: any

const BASE_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
}

/** Mantido por compatibilidade (spread em respostas). A origem é aplicada por withCors. */
export const corsHeaders: Record<string, string> = { ...BASE_HEADERS }

function allowedOrigins(): string[] {
  const env = (k: string) => (Deno.env.get(k) ?? '') as string
  return [
    ...env('CORS_ALLOWED_ORIGINS').split(','),
    env('NEXT_PUBLIC_DOMUS_URL'),
    env('APP_URL'),
    env('ADMIN_URL'),
  ]
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean)
}

let warned = false
function resolveOrigin(origin: string | null): string | null {
  const list = allowedOrigins()
  if (list.length === 0) {
    if (!warned) {
      console.warn('[cors] CORS_ALLOWED_ORIGINS não configurado — respondendo com *')
      warned = true
    }
    return '*'
  }
  if (origin && list.includes(origin.replace(/\/+$/, ''))) return origin
  return null
}

/**
 * Envolve o handler do Deno.serve: responde o preflight e aplica a origem
 * permitida em toda resposta. Origem fora da lista → sem
 * Access-Control-Allow-Origin (o browser bloqueia a leitura).
 */
export function withCors(handler: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    const allow = resolveOrigin(req.headers.get('Origin'))
    if (req.method === 'OPTIONS') {
      const h = new Headers(BASE_HEADERS)
      if (allow) h.set('Access-Control-Allow-Origin', allow)
      h.set('Vary', 'Origin')
      return new Response('ok', { headers: h })
    }
    const res = await handler(req)
    const h = new Headers(res.headers)
    h.delete('Access-Control-Allow-Origin')
    if (allow) h.set('Access-Control-Allow-Origin', allow)
    h.append('Vary', 'Origin')
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h })
  }
}

/** Preflight para handlers ainda não envolvidos por withCors. */
export function handleCors(req: Request): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  return null
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  })
}

export function error(message: string, status = 400): Response {
  return json({ error: message }, { status })
}

/**
 * Erro de banco/infra: detalhe só no log do servidor; o cliente recebe
 * mensagem genérica + código de correlação (SECURITY-AUDIT #15).
 */
export function dbError(e: { message?: string; code?: string } | null | undefined, context: string): Response {
  const ref = crypto.randomUUID().slice(0, 8).toUpperCase()
  console.error(`[${context}] ref=E-${ref}`, e?.code ?? '', e?.message ?? '')
  return json(
    { error: 'Não foi possível concluir. Tente de novo em um momento.', code: `E-${ref}` },
    { status: 500 },
  )
}
