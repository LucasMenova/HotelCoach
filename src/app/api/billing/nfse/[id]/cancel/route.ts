/**
 * POST /api/billing/nfse/[id]/cancel — cancela NFS-e emitida.
 * STUB — Sprint 4C. Cada município tem regra de prazo (geralmente 24-72h).
 */
import { NextRequest, NextResponse } from 'next/server'

type CancelBody = { reason?: string }

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  let body: CancelBody = {}
  try { body = await request.json() } catch {}

  if (!body.reason) {
    return NextResponse.json(
      { ok: false, error: 'missing_required_fields', required: ['reason'] },
      { status: 400 },
    )
  }

  return NextResponse.json(
    {
      ok: false,
      error: 'provider_not_configured',
      _expected_success_shape: {
        ok: true,
        invoice: {
          id: params.id,
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
          cancellation_reason: body.reason,
        },
      },
    },
    { status: 501 },
  )
}
