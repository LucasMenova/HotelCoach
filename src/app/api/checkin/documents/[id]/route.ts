/**
 * GET /api/checkin/documents/[id] — abre a foto de documento do check-in
 * online (gerência).
 *
 * checkin_online_document_access (sessão do usuário) exige owner/manager
 * da propriedade, recusa foto vencida/descartada, conta o acesso e grava
 * pre_checkin.document_accessed em event_log. Só então o service role gera
 * uma URL assinada de 60 s. ?format=json devolve a URL; sem isso, 302.
 */
import { NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { fail, purgeExpiredDocuments, service } from '../../_lib/server'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const id = params.id
  if (!id || id.length > 80) return fail('not_found', 404)

  const cookieStore = cookies()
  const auth = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
  })
  const {
    data: { user },
  } = await auth.auth.getUser()
  if (!user) return fail('unauthenticated', 401)

  const svc = service()
  if (svc) await purgeExpiredDocuments(svc, 10)

  const { data, error } = await auth.rpc('checkin_online_document_access', { p_document_id: id })
  const res = data as { ok: boolean; error?: string; bucket?: string; path?: string; purged_at?: string; purge_reason?: string } | null
  if (error || !res) return fail('access_failed', 500)
  if (!res.ok) {
    const status = res.error === 'forbidden' ? 403 : res.error === 'purged' ? 410 : 404
    return fail(res.error ?? 'not_found', status, { purged_at: res.purged_at, purge_reason: res.purge_reason })
  }
  if (!svc) return fail('service_unavailable', 503)

  const signed = await svc.storage.from(res.bucket!).createSignedUrl(res.path!, 60)
  if (signed.error || !signed.data?.signedUrl) return fail('file_unavailable', 404)

  if (new URL(request.url).searchParams.get('format') === 'json') {
    return NextResponse.json({ ok: true, url: signed.data.signedUrl, expires_in: 60 }, { headers: { 'Cache-Control': 'no-store' } })
  }
  return NextResponse.redirect(signed.data.signedUrl, { status: 302, headers: { 'Cache-Control': 'no-store' } })
}
