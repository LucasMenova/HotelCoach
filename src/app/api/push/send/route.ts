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
 * Auth: o caller precisa estar logado. Não checamos a property aqui — quem
 * sabe quem mandar é o caller (que já passou pelo RPC chat_send_message
 * com RLS aplicada). O endpoint faz fan-out de Web Push usando service key
 * pra ler push_subscriptions.
 *
 * Subscriptions com 410 Gone são removidas (endpoint expirado).
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getServiceClient } from '@/lib/supabase'
import webpush from 'web-push'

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
}

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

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

  if (!body.to_auth_user_ids?.length || !body.title) {
    return NextResponse.json(
      { ok: false, error: 'missing_required_fields', required: ['to_auth_user_ids', 'title'] },
      { status: 400 },
    )
  }

  const svc = getServiceClient()
  const { data: subs, error } = await svc
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth_secret')
    .in('auth_user_id', body.to_auth_user_ids)

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  }
  if (!subs?.length) {
    return NextResponse.json({ ok: true, sent: 0, removed: 0, message: 'no_subscriptions' })
  }

  const payload = JSON.stringify({
    title: body.title,
    body: body.body ?? '',
    url: body.url ?? '/manager/chat',
    tag: body.tag,
  })

  let sent = 0
  let removed = 0
  const removeIds: string[] = []

  await Promise.all(subs.map(async (s) => {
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

  return NextResponse.json({ ok: true, sent, removed })
}
