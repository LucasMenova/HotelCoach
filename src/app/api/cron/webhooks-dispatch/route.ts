/**
 * /api/cron/webhooks-dispatch — despacho de webhooks de saída.
 *
 * GET  (Vercel Cron, a cada minuto): `Authorization: Bearer <CRON_SECRET>`.
 *      Reivindica até 40 entregas vencidas (SKIP LOCKED), assina com
 *      HMAC-SHA256 e reporta cada resultado; depois roda a limpeza de
 *      contadores, idempotência e logs antigos. Sem CRON_SECRET configurado
 *      a rota recusa (503) — nunca roda aberta.
 *
 * POST { delivery_id } (painel /manager/developers): envio imediato de um
 *      evento de teste ou reenvio. Exige sessão de owner/manager com acesso
 *      à entrega (RLS de webhook_deliveries).
 */
import { timingSafeEqual } from 'crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { getServiceClient } from '@/lib/supabase'
import { dispatchWebhooks } from '@/lib/public-api/webhooks.server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

function bearerMatches(header: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`)
  const given = Buffer.from(header ?? '')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json({ ok: false, error: 'cron_secret_not_configured' }, { status: 503 })
  }
  if (!bearerMatches(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }

  const svc = getServiceClient()
  try {
    const summary = await dispatchWebhooks(svc, { limit: 40, concurrency: 8 })
    const { data: cleanup } = await svc.rpc('public_api_housekeeping')
    return NextResponse.json({
      ok: true,
      claimed: summary.claimed,
      succeeded: summary.succeeded,
      retrying: summary.retrying,
      failed: summary.failed,
      cleanup: cleanup ?? null,
    })
  } catch (e) {
    console.error('[webhooks-dispatch]', e instanceof Error ? e.message : String(e))
    return NextResponse.json({ ok: false, error: 'dispatch_failed' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  // JSON obrigatório: impede POST cross-site via formulário simples.
  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
    return NextResponse.json({ ok: false, error: 'unsupported_media_type' }, { status: 415 })
  }
  let body: { delivery_id?: unknown } = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  const deliveryId = typeof body.delivery_id === 'string' ? body.delivery_id : ''
  if (!/^whd_[A-Za-z0-9_]{1,80}$/.test(deliveryId)) {
    return NextResponse.json({ ok: false, error: 'invalid_request' }, { status: 400 })
  }

  const cookieStore = cookies()
  const auth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const {
    data: { user },
  } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })

  // RLS: só owner/manager do hotel enxergam a entrega.
  const { data: visible } = await auth.from('webhook_deliveries').select('id').eq('id', deliveryId).maybeSingle()
  if (!visible) return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })

  try {
    const summary = await dispatchWebhooks(getServiceClient(), { deliveryId, limit: 1, concurrency: 1 })
    const result = summary.results[0]
    if (!result) return NextResponse.json({ ok: false, error: 'not_dispatchable' }, { status: 409 })
    return NextResponse.json({ ok: result.ok, result })
  } catch (e) {
    console.error('[webhooks-dispatch] manual', e instanceof Error ? e.message : String(e))
    return NextResponse.json({ ok: false, error: 'dispatch_failed' }, { status: 500 })
  }
}
