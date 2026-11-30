/** POST /api/fiscal/invoices/[id]/cancel { reason } — NFS-e ou NFC-e. */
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
