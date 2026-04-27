/**
 * POST /api/push/send — dispara notificação Web Push pra um usuário.
 *
 * STUB — Sprint 4B.
 *
 * Body:
 *   { to_auth_user_id, title, body, url?, tag? }
 *
 * Quando ligado:
 *   - Lê push_subscriptions WHERE auth_user_id = $1
 *   - Para cada uma, envia via web-push lib usando VAPID keys
 *   - Remove subscriptions com 410 Gone
 */
import { NextRequest, NextResponse } from 'next/server'

type SendBody = {
  to_auth_user_id?: string
  title?: string
  body?: string
  url?: string
  tag?: string
}

export async function POST(request: NextRequest) {
  let body: SendBody = {}
  try { body = await request.json() } catch {}

  if (!body.to_auth_user_id || !body.title) {
    return NextResponse.json(
      { ok: false, error: 'missing_required_fields', required: ['to_auth_user_id', 'title'] },
      { status: 400 },
    )
  }

  return NextResponse.json(
    { ok: false, error: 'push_not_configured', message: 'Sprint 4B vai habilitar.' },
    { status: 501 },
  )
}
