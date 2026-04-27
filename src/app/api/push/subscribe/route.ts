/**
 * POST /api/push/subscribe — registra endpoint Web Push do navegador.
 *
 * STUB — Sprint 4B (Chat + Push). Implementação completa quando montarmos
 * o sistema de chat. Por hora, persiste a subscription mas não dispara nada.
 *
 * Body:
 *   { endpoint, keys: { p256dh, auth }, user_agent? }
 *
 * Quando ligado:
 *   - Persiste em push_subscriptions (auth_user_id, endpoint, keys, ua).
 *   - Dedup por endpoint (UNIQUE constraint).
 *   - Limpa subscriptions expiradas via cron (410 Gone do FCM/APNs).
 */
import { NextRequest, NextResponse } from 'next/server'

type SubscribeBody = {
  endpoint?: string
  keys?: { p256dh?: string; auth?: string }
  user_agent?: string
}

export async function POST(request: NextRequest) {
  let body: SubscribeBody = {}
  try { body = await request.json() } catch {}

  if (!body.endpoint || !body.keys?.p256dh || !body.keys?.auth) {
    return NextResponse.json(
      { ok: false, error: 'missing_required_fields', required: ['endpoint', 'keys.p256dh', 'keys.auth'] },
      { status: 400 },
    )
  }

  // TODO Sprint 4B: persistir em push_subscriptions
  return NextResponse.json({ ok: true, queued: true, persisted: false }, { status: 200 })
}
