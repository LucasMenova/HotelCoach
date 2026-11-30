/**
 * POST /api/billing/nfse/issue
 *
 * Emite NFS-e de hospedagem a partir de um folio FECHADO, pelo emissor
 * conectado pelo hotel em Integrações (Focus NFe ou PlugNotas). Sem
 * credenciais, emite em modo demonstração (simulated=true).
 *
 * Corpo: { folio_id, customer?: { name, doc_type: 'cpf'|'cnpj'|'foreign', doc_number,
 *          email, phone, address, iss_retained, notes } }
 *        ou { invoice_id } para reenviar nota em fila/com erro.
 * Campos legados (customer_name, customer_doc_type, …) continuam aceitos.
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
  return handleIssue('nfse', body)
}
