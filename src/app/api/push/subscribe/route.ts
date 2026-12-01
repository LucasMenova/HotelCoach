/**
 * POST /api/push/subscribe — registra Web Push subscription do device atual.
 *
 * Body: { endpoint, keys: { p256dh, auth }, user_agent? }
 *
 * O endpoint chama o RPC push_register_subscription (SECURITY DEFINER) que
 * faz UPSERT em push_subscriptions com auth_user_id = auth.uid() e
 * conflict-resolution por endpoint UNIQUE.
 *
 * O cliente precisa estar logado (cookie Supabase). Sem cookie → 401.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { isAllowedPushEndpoint } from '@/lib/push-endpoint'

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
  // O servidor faz POST nesse endpoint ao enviar push: só serviços de push reais.
  if (!isAllowedPushEndpoint(body.endpoint)) {
    return NextResponse.json({ ok: false, error: 'invalid_endpoint' }, { status: 400 })
  }

  const cookieStore = cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: () => {}, // read-only
      },
    },
  )

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })
  }

  const { data, error } = await supabase.rpc('push_register_subscription', {
    p_endpoint: body.endpoint,
    p_p256dh: body.keys.p256dh,
    p_auth_secret: body.keys.auth,
    p_user_agent: (body.user_agent ?? request.headers.get('user-agent') ?? '').slice(0, 300) || null,
  })

  if (error || !data?.ok) {
    if (error) console.error('[push/subscribe]', error.message)
    const code = typeof data?.error === 'string' ? data.error : 'rpc_failed'
    return NextResponse.json(
      { ok: false, error: code },
      { status: code === 'invalid_endpoint' || code === 'invalid_keys' ? 400 : 500 },
    )
  }

  return NextResponse.json({ ok: true, id: data.id })
}
