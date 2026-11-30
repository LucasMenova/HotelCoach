/**
 * GET /api/fiscal/invoices/[id]/document?kind=pdf|xml[&download=1]
 * PDF/XML da nota. Emissor real: proxy autenticado (ou redirect para o
 * DANFSE público). Modo demonstração: documento gerado, sem valor fiscal.
 */
import { NextRequest } from 'next/server'
import { handleDocument } from '@/lib/integrations/fiscal/routes.server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const kind = request.nextUrl.searchParams.get('kind') === 'xml' ? 'xml' : 'pdf'
  return handleDocument(params.id, kind, request.nextUrl.searchParams.get('download') === '1')
}
