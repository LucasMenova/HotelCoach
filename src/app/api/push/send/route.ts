/**
 * POST /api/push/send — dispara Web Push pra todos os devices de um user.
 *
 * Body:
 *   {
 *     to_auth_user_ids: string[]  // múltiplos auth.users.id
 *     title: string
 *     body: string
 *     url?: string                  // /manager/chat por padrão
 *     tag?: string                  // dedup do mesmo evento
 *   }
 *
 *     property_id?: string          // restringe a um hotel do remetente
 *
 * Auth: o caller precisa estar logado e só alcança quem divide uma
 * propriedade com ele (property_memberships). Antes qualquer usuário
 * mandava push com título/URL arbitrários para usuários de qualquer hotel.
 * A URL do clique é sempre caminho interno; endpoints fora dos serviços de
 * push conhecidos são ignorados (SSRF). Até 50 destinatários por chamada.
 *
 * Subscriptions com 410 Gone são removidas (endpoint expirado).
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'
import webpush from 'web-push'
import { clampText, isAllowedPushEndpoint, safeInternalPath } from '@/lib/push-endpoint'

const VAPID_PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:noreply@example.com'

if (VAPID_PUBLIC && VAPID_PRIVATE) {
  try { webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE) } catch {}
}

type SendBody = {
  to_auth_user_ids?: string[]
  title?: string
  body?: string
  url?: string
  tag?: string
  property_id?: string
}

const MAX_RECIPIENTS = 50

export async function POST(request: NextRequest) {
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) {
    return NextResponse.json({ ok: false, error: 'vapid_not_configured' }, { status: 501 })
  }

  // Caller precisa estar autenticado
  const cookieStore = cookies()
  const auth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })

  let body: SendBody = {}
  try { body = await request.json() } catch {}

  const requested = Array.isArray(body.to_auth_user_ids)
    ? Array.from(new Set(body.to_auth_user_ids.filter((v): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v))))
    : []
  if (!requested.length || typeof body.title !== 'string' || !body.title.trim()) {
    return NextResponse.json(
      { ok: false, error: 'missing_required_fields', required: ['to_auth_user_ids', 'title'] },
      { status: 400 },
    )
  }
  if (requested.length > MAX_RECIPIENTS) {
    return NextResponse.json({ ok: false, error: 'too_many_recipients', max: MAX_RECIPIENTS }, { status: 400 })
  }

  const svc = getServiceClient()

  // Propriedades do remetente (opcionalmente restritas a uma).
  const { data: myMemberships, error: memErr } = await svc
    .from('property_memberships')
    .select('property_id')
    .eq('auth_user_id', user.id)
  if (memErr) {
    console.error('[push/send] memberships:', memErr.message)
    return NextResponse.json({ ok: false, error: 'internal_error' }, { status: 500 })
  }
  let propertyIds = (myMemberships ?? []).map((m) => m.property_id as string)
  if (body.property_id) {
    if (!propertyIds.includes(body.property_id)) {
      return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })
    }
    propertyIds = [body.property_id]
  }
  if (!propertyIds.length) {
    return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })
  }

  // Destinatários: só quem é membro de uma dessas propriedades.
  const { data: peers, error: peerErr } = await svc
    .from('property_memberships')
    .select('auth_user_id')
    .in('property_id', propertyIds)
    .in('auth_user_id', requested)
  if (peerErr) {
    console.error('[push/send] peers:', peerErr.message)
    return NextResponse.json({ ok: false, error: 'internal_error' }, { status: 500 })
  }
  const allowed = Array.from(new Set((peers ?? []).map((p) => p.auth_user_id as string)))
  const skipped = requested.length - allowed.length
  if (!allowed.length) {
    return NextResponse.json({ ok: true, sent: 0, removed: 0, skipped, message: 'no_recipients' })
  }

  const { data: subs, error } = await svc
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth_secret')
    .in('auth_user_id', allowed)

  if (error) {
    console.error('[push/send] subscriptions:', error.message)
    return NextResponse.json({ ok: false, error: 'internal_error' }, { status: 500 })
  }
  const targets = (subs ?? []).filter((s) => isAllowedPushEndpoint(s.endpoint))
  if (!targets.length) {
    return NextResponse.json({ ok: true, sent: 0, removed: 0, skipped, message: 'no_subscriptions' })
  }

  const payload = JSON.stringify({
    title: clampText(body.title, 120),
    body: clampText(body.body, 500),
    url: safeInternalPath(body.url, '/manager/chat'),
    tag: clampText(body.tag, 80) || undefined,
  })

  let sent = 0
  let removed = 0
  const removeIds: string[] = []

  await Promise.all(targets.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth_secret } },
        payload,
        { TTL: 60 * 60 * 24 }, // 24h
      )
      sent++
    } catch (err) {
      const e = err as { statusCode?: number; message?: string }
      // 404 / 410 = endpoint morto, remove
      if (e.statusCode === 404 || e.statusCode === 410) {
        removeIds.push(s.id)
        removed++
      } else {
        console.warn(`[push/send] ${s.id} failed:`, e.statusCode, e.message)
      }
    }
  }))

  if (removeIds.length) {
    await svc.from('push_subscriptions').delete().in('id', removeIds)
  }

  return NextResponse.json({ ok: true, sent, removed, skipped })
}
