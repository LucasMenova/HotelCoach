/**
 * POST /api/fiscal/nfce/issue — NFC-e de uma comanda fechada do restaurante/bar.
 * Corpo: { order_id, customer?: { doc_number (CPF/CNPJ na nota), name, email } }
 *        ou { invoice_id } para reenviar.
 */
import { NextRequest } from 'next/server'
import { handleIssue } from '@/lib/integrations/fiscal/routes.server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  let body: Record<string, unknown> = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  return handleIssue('nfce', body)
}
