/**
 * POST /api/payments/webhook — rota legada (sem provedor no caminho).
 *
 * Mantida para URLs já cadastradas em painéis. Detecta o provedor pelos
 * cabeçalhos/corpo e delega para o mesmo handler de
 * /api/payments/webhook/[provider]. Prefira a rota com provedor.
 */
import { NextResponse } from 'next/server'
import { detectWebhookProvider, handlePaymentWebhook } from '@/lib/integrations/payments/server'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const rawBody = await request.text()
  const provider = detectWebhookProvider(request.headers, rawBody, request.url)
  if (!provider) return NextResponse.json({ ok: true, ignored: 'unknown_provider' })
  const res = await handlePaymentWebhook(provider, { headers: request.headers, rawBody, url: request.url })
  return NextResponse.json(res.body, { status: res.status })
}
