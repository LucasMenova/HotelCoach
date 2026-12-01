/**
 * GET /api/kiosk/cron/purge — retenção de documentos do quiosque.
 *
 * Remove do bucket privado as fotos de documento vencidas (retenção de cada
 * hotel, default 72 h) e marca códigos de fechadura expirados.
 * Auth: Vercel Cron envia `Authorization: Bearer <CRON_SECRET>`.
 * Agendar em vercel.json: { "path": "/api/kiosk/cron/purge", "schedule": "17 * * * *" }.
 */
import type { NextRequest } from 'next/server'
import { json, purgeExpiredDocuments, serviceClient } from '../../_lib/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return json({ ok: false, error: 'unauthorized' }, 401)
  }
  const db = serviceClient()
  if (!db) return json({ ok: false, error: 'server_not_configured' }, 503)

  let purged = 0
  for (let round = 0; round < 5; round++) {
    const n = await purgeExpiredDocuments(db, null, 500)
    purged += n
    if (n < 500) break
  }

  const { data: expired } = await db
    .from('room_access_codes')
    .update({ status: 'expired', updated_at: new Date().toISOString() })
    .in('status', ['active', 'expiring'])
    .lt('valid_until', new Date().toISOString())
    .select('id')

  return json({ ok: true, purged, codes_expired: expired?.length ?? 0 })
}
