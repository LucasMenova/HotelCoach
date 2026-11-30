/**
 * POST /api/kiosk/manager/:action — ações da gerência que precisam do
 * servidor (storage privado, provedor de fechaduras). Exige sessão do
 * usuário com papel owner/manager na propriedade (RPCs checam o papel).
 *
 *   document     { document_id }               URL assinada de 60 s (acesso auditado)
 *   purge        { property_id, document_id? } descarta documento(s) do bucket
 *   locks        { property_id }               fechaduras da conta TTLock + sincroniza bateria
 *   test-locks   { property_id }               testa credenciais TTLock e atualiza status
 *   revoke-key   { property_id, code_id }      revoga senha ativa
 *   reissue-key  { property_id, reservation_id } nova senha para hóspede in-house
 */
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import type { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getPropertyIntegration, setIntegrationStatus } from '@/lib/integrations/credentials.server'
import {
  checkLocksIntegration,
  issueRoomKey,
  listProviderLocks,
  revokeAccessCode,
  revokeReservationKeys,
} from '@/lib/integrations/locks/server'
import { json, purgeDocuments, purgeExpiredDocuments, serviceClient, str, zonedDateTime } from '../../_lib/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function userClient(): SupabaseClient {
  const store = cookies()
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => store.getAll(), setAll: () => {} } },
  ) as unknown as SupabaseClient
}

async function assertManager(user: SupabaseClient, propertyId: string): Promise<boolean> {
  if (!propertyId) return false
  const { error } = await user.rpc('kiosk_manager_check', { p_property_id: propertyId })
  return !error
}

export async function POST(req: NextRequest, { params }: { params: { action: string } }) {
  let body: Record<string, unknown> = {}
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    /* corpo vazio */
  }

  const user = userClient()
  const {
    data: { user: authUser },
  } = await user.auth.getUser()
  if (!authUser) return json({ ok: false, error: 'unauthenticated' }, 401)

  const svc = serviceClient()
  if (!svc) return json({ ok: false, error: 'server_not_configured' }, 503)

  const action = params.action

  // Documento: a própria RPC checa papel, audita e devolve o caminho.
  if (action === 'document') {
    const { data, error } = await user.rpc('kiosk_document_access', { p_document_id: str(body.document_id, 80) })
    if (error) return json({ ok: false, error: 'forbidden' }, 403)
    const doc = data as { ok: boolean; error?: string; bucket?: string; path?: string; kind?: string }
    if (!doc?.ok || !doc.bucket || !doc.path) return json(doc ?? { ok: false, error: 'not_found' })
    const { data: signed, error: signErr } = await svc.storage.from(doc.bucket).createSignedUrl(doc.path, 60)
    if (signErr || !signed?.signedUrl) return json({ ok: false, error: 'file_unavailable' })
    return json({ ok: true, url: signed.signedUrl, kind: doc.kind, expires_in: 60 })
  }

  const propertyId = str(body.property_id, 80)
  if (!(await assertManager(user, propertyId))) return json({ ok: false, error: 'forbidden' }, 403)

  switch (action) {
    case 'purge': {
      const documentId = str(body.document_id, 80)
      if (!documentId) {
        const n = await purgeExpiredDocuments(svc, propertyId, 500)
        return json({ ok: true, purged: n })
      }
      const { data: doc } = await svc
        .from('kiosk_documents')
        .select('id, property_id, storage_bucket, storage_path, purged_at')
        .eq('id', documentId)
        .eq('property_id', propertyId)
        .maybeSingle()
      if (!doc) return json({ ok: false, error: 'not_found' }, 404)
      if (doc.purged_at) return json({ ok: true, purged: 0 })
      const n = await purgeDocuments(
        svc,
        [{ id: doc.id as string, property_id: propertyId, bucket: doc.storage_bucket as string, path: doc.storage_path as string }],
        'manual',
      )
      return json({ ok: true, purged: n })
    }

    case 'locks': {
      const res = await listProviderLocks(propertyId)
      if (!res.ok) return json(res)
      if (!res.simulated && res.locks.length) {
        await svc.rpc('kiosk_locks_sync_apply', {
          p_property_id: propertyId,
          p_provider: 'ttlock',
          p_locks: res.locks.map((l) => ({ id: l.id, battery: l.battery, has_gateway: l.hasGateway, alias: l.alias })),
        })
      }
      return json(res)
    }

    case 'test-locks': {
      const integration = await getPropertyIntegration(propertyId, 'locks')
      if (!integration || integration.status === 'disconnected' || !Object.keys(integration.secrets).length) {
        return json({ ok: false, error: 'not_configured' })
      }
      const r = await checkLocksIntegration(integration)
      await setIntegrationStatus(propertyId, 'locks', r.ok ? 'connected' : 'error', r.ok ? null : r.error)
      return json(r)
    }

    case 'revoke-key': {
      const r = await revokeAccessCode(propertyId, str(body.code_id, 80))
      if (!r) return json({ ok: false, error: 'not_found' }, 404)
      return json({ ok: true, ...r })
    }

    case 'reissue-key': {
      const reservationId = str(body.reservation_id, 80)
      const { data: res } = await svc
        .from('reservations')
        .select('id, status, check_out_date, confirmation_code')
        .eq('id', reservationId)
        .eq('property_id', propertyId)
        .maybeSingle()
      if (!res || res.status !== 'checked_in') return json({ ok: false, error: 'not_in_house' })
      const { data: item } = await svc
        .from('reservation_items')
        .select('room_id')
        .eq('reservation_id', reservationId)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle()
      if (!item?.room_id) return json({ ok: false, error: 'no_room' })
      const { data: settings } = await svc
        .from('kiosk_settings')
        .select('checkout_until, timezone')
        .eq('property_id', propertyId)
        .maybeSingle()
      const until = (settings?.checkout_until as string | undefined)?.slice(0, 5) ?? '12:00'
      const validUntil = zonedDateTime(
        String(res.check_out_date),
        until,
        (settings?.timezone as string | undefined) ?? 'America/Sao_Paulo',
      )
      const validFrom = new Date()
      if (!(validUntil > validFrom)) return json({ ok: false, error: 'stay_ended' })

      await revokeReservationKeys(propertyId, reservationId)
      const issued = await issueRoomKey(propertyId, {
        reservationId,
        roomId: item.room_id as string,
        validFrom,
        validUntil,
        label: `Hóspede · ${res.confirmation_code}`,
        issuedVia: 'manager',
      })
      if (!issued.ok) return json({ ok: false, error: issued.code, message: issued.error })
      return json({
        ok: true,
        code: issued.code,
        valid_until: issued.validUntil,
        simulated: issued.simulated,
        note: issued.note ?? null,
      })
    }

    default:
      return json({ ok: false, error: 'not_found' }, 404)
  }
}
