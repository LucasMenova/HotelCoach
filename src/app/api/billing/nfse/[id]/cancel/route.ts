/**
 * POST /api/billing/nfse/[id]/cancel  { reason } — cancela no emissor.
 * Motivo de 15 a 255 caracteres. Prazo de cancelamento é regra de cada
 * prefeitura (NFS-e) ou 30 minutos (NFC-e); o emissor recusa fora do prazo.
 */
import { NextRequest } from 'next/server'
import { handleCancel } from '@/lib/integrations/fiscal/routes.server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  let body: Record<string, unknown> = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  return handleCancel(params.id, body)
}
