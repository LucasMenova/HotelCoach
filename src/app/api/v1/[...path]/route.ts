/**
 * Qualquer rota inexistente sob /api/v1 responde no envelope de erro da API
 * (em vez da página 404 HTML do Next).
 */
import { jsonError } from '@/lib/public-api/http.server'

export const dynamic = 'force-dynamic'

function notFound() {
  return jsonError(404, 'route_not_found', 'Rota não encontrada. Veja /api/v1/openapi.json.')
}

export const GET = notFound
export const POST = notFound
export const PUT = notFound
export const PATCH = notFound
export const DELETE = notFound
