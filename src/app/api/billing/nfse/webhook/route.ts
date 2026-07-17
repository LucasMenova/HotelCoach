/**
 * POST /api/billing/nfse/webhook
 *
 * Endpoint que o provedor fiscal chama quando NFS-e muda de status
 * (issued | cancelled | error). STUB — Sprint 4C.
 *
 * Quando ligado:
 *   - Validará assinatura HMAC do provedor (header X-Signature).
 *   - Atualizará fiscal_invoices.status / pdf_url / xml_url / nf_number.
 *   - Emitirá event_log: invoice.issued | invoice.cancelled | invoice.error.
 */
import { NextRequest, NextResponse } from 'next/server'

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

export async function POST(_request: NextRequest) {
  // Sem provedor: aceita silenciosamente pra evitar retry storm em testes.
  return NextResponse.json({ ok: true, ignored: 'provider_not_configured' }, { status: 200 })
}
