/**
 * POST /api/billing/nfse/webhook — rota legada. Prefira
 * /api/fiscal/webhook/focus_nfe ou /api/fiscal/webhook/plugnotas.
 * Detecta o provedor pelo formato do payload e delega.
 */
import { NextRequest, NextResponse } from 'next/server'
import { handleFiscalWebhook } from '@/lib/integrations/fiscal/service.server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  let payload: Record<string, unknown> = {}
  try {
    payload = await request.json()
  } catch {
    return NextResponse.json({ ok: true, ignored: 'invalid_body' })
  }
  const provider = 'idIntegracao' in payload || 'documents' in payload ? 'plugnotas' : 'focus_nfe'
  try {
    const res = await handleFiscalWebhook(provider, payload)
    return NextResponse.json({ ok: true, ...res })
  } catch (err) {
    console.error('[fiscal] legacy webhook failed', err)
    return NextResponse.json({ ok: true, handled: false })
  }
}
