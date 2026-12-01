/**
 * GET /api/billing/nfse/[id] — detalhe da nota; se estiver processando,
 * consulta o emissor antes de responder (?sync=0 desliga a consulta).
 */
import { NextRequest } from 'next/server'
import { handleGet } from '@/lib/integrations/fiscal/routes.server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  return handleGet(params.id, request.nextUrl.searchParams.get('sync') !== '0')
}
