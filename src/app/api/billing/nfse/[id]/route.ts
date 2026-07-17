/**
 * GET /api/billing/nfse/[id] — consulta status de uma NFS-e.
 * STUB — Sprint 4C.
 */
import { NextRequest, NextResponse } from 'next/server'

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  return NextResponse.json(
    {
      ok: false,
      error: 'provider_not_configured',
      _expected_success_shape: {
        ok: true,
        invoice: {
          id: params.id,
          nf_number: null,
          status: 'queued', // queued | issued | error | cancelled
          pdf_url: null,
          xml_url: null,
          issued_at: null,
          cancelled_at: null,
          error_message: null,
        },
      },
    },
    { status: 501 },
  )
}
