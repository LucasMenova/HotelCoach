/**
 * GET  /api/fiscal/invoices/[id]          detalhe (+ consulta ao emissor se processando)
 * POST /api/fiscal/invoices/[id] {action:'send'}  reenvia nota em fila/com erro
 */
import { NextRequest, NextResponse } from 'next/server'
import { handleGet, handleIssue } from '@/lib/integrations/fiscal/routes.server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  return handleGet(params.id, request.nextUrl.searchParams.get('sync') !== '0')
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  let body: Record<string, unknown> = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  if (body.action !== 'send') return NextResponse.json({ ok: false, error: 'invalid_action' }, { status: 400 })
  const docType = body.doc_type === 'nfce' ? 'nfce' : 'nfse'
  return handleIssue(docType, { invoice_id: params.id })
}
