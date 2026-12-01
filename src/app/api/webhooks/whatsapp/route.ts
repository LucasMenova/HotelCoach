/**
 * /api/webhooks/whatsapp — webhook da WhatsApp Cloud API (Meta).
 *
 * Rota pública (sem sessão). Toda a lógica e a validação ficam em
 * src/lib/integrations/messaging/whatsapp-webhook.server.ts:
 *   GET  → handshake hub.verify_token / hub.challenge
 *   POST → assinatura X-Hub-Signature-256 com o app_secret do hotel dono do
 *          phone_number_id; mensagens recebidas e status de entrega.
 *
 * URL a configurar no app da Meta: {NEXT_PUBLIC_MOBIUS_URL}/api/webhooks/whatsapp
 * (campo "messages").
 */
import { NextRequest, NextResponse } from 'next/server'
import { processWhatsAppWebhook, verifyToken } from '@/lib/integrations/messaging/whatsapp-webhook.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams
  const mode = params.get('hub.mode')
  const token = params.get('hub.verify_token') ?? ''
  const challenge = params.get('hub.challenge') ?? ''
  if (mode === 'subscribe' && challenge && (await verifyToken(token))) {
    return new NextResponse(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } })
  }
  return new NextResponse('forbidden', { status: 403 })
}

export async function POST(req: NextRequest) {
  const raw = await req.text()
  const signature = req.headers.get('x-hub-signature-256')
  try {
    const result = await processWhatsAppWebhook(raw, signature)
    // Assinatura inválida para um hotel conhecido → 401. Número sem hotel
    // cadastrado ou payload de outro objeto → 200 (ignorado, sem reenvio).
    if (!result.verified && result.invalidSignature > 0) {
      return NextResponse.json({ ok: false, error: 'invalid_signature' }, { status: 401 })
    }
    return NextResponse.json({ ok: true, received: result.received, statuses: result.statuses })
  } catch (e) {
    console.error('[whatsapp-webhook]', e instanceof Error ? e.message : e)
    // 500 faz a Meta reenviar; o processamento é idempotente pelo wamid.
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
