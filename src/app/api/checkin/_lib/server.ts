/**
 * Helpers das rotas públicas do check-in online (/api/checkin/[token]/*).
 *
 * O hóspede não tem sessão: o token do link é a credencial. As RPCs de
 * escrita sensível (documento, pagamento, conclusão) só executam com o
 * service role e revalidam o token no banco. Pasta `_lib` é privada.
 */
import 'server-only'
import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'

export const CHECKIN_BUCKET = 'checkin-documents'

const TOKEN_RE = /^[A-Za-z0-9_\-]{8,200}$/

export function validToken(token: string | undefined): token is string {
  return !!token && TOKEN_RE.test(token)
}

export function fail(error: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function service() {
  try {
    return getServiceClient()
  } catch {
    return null
  }
}

export type ServiceClient = NonNullable<ReturnType<typeof service>>

/** HTTP para os códigos de erro das RPCs checkin_online_*. */
export function statusFor(code: string | undefined): number {
  switch (code) {
    case 'invalid_token':
      return 404
    case 'expired':
      return 410
    case 'reservation_closed':
    case 'already_approved':
      return 409
    case 'data_first':
    case 'incomplete':
      return 422
    default:
      return 400
  }
}

/**
 * Purga oportunista: apaga do bucket as fotos vencidas e marca no banco.
 * Roda no upload e na abertura pela gerência (barato, limite pequeno).
 */
export async function purgeExpiredDocuments(svc: ServiceClient, limit = 20): Promise<number> {
  try {
    const { data } = await svc.rpc('checkin_online_documents_due', { p_limit: limit })
    const due = (data as Array<{ id: string; bucket: string; path: string }> | null) ?? []
    if (!due.length) return 0
    const byBucket = new Map<string, string[]>()
    for (const d of due) byBucket.set(d.bucket, [...(byBucket.get(d.bucket) ?? []), d.path])
    for (const [bucket, paths] of Array.from(byBucket.entries())) {
      await svc.storage.from(bucket).remove(paths)
    }
    const { data: n } = await svc.rpc('checkin_online_documents_mark_purged', {
      p_ids: due.map((d) => d.id),
      p_reason: 'retention',
    })
    return typeof n === 'number' ? n : 0
  } catch {
    return 0
  }
}
