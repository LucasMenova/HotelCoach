/**
 * Regras de segurança do Web Push, compartilhadas pelas rotas /api/push/*.
 *
 * O servidor faz POST no endpoint gravado pelo navegador. Sem allowlist, um
 * usuário registrava http://169.254.169.254/… ou qualquer URL e usava o
 * servidor como proxy (SSRF). Mesma regra de sec_push_endpoint_ok (migration 115).
 */

const PUSH_HOST_PATTERNS: RegExp[] = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
]

export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false
  return PUSH_HOST_PATTERNS.some((re) => re.test(url.hostname))
}

/** Só caminho relativo do próprio app (nada de https://… nem //host). */
export function safeInternalPath(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  const path = raw.trim()
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || path.length > 300) return fallback
  return path
}

export function clampText(raw: unknown, max: number): string {
  return typeof raw === 'string' ? raw.slice(0, max) : ''
}
