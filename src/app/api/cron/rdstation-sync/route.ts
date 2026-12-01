/**
 * GET /api/cron/rdstation-sync  (Vercel Cron, opcional — sugerido diário)
 *
 * Para cada hotel com RD Station conectado, envia os hóspedes com
 * consentimento que mudaram desde o último envio e revoga quem retirou o
 * consentimento. Idempotente (hash por hóspede em marketing_contact_sync).
 *
 * Auth: Authorization: Bearer <CRON_SECRET>. Sem segredo configurado, recusa.
 */
import { NextRequest, NextResponse } from 'next/server'
import { listRdStationProperties, syncRdStation } from '@/lib/integrations/marketing/rdstation'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ ok: false, error: 'cron_misconfigured' }, { status: 503 })
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }

  const out = []
  for (const propertyId of await listRdStationProperties()) {
    const r = await syncRdStation(propertyId, { limit: 500 })
    out.push({ propertyId, ok: r.ok, sent: r.sent, revoked: r.revoked, failed: r.failed, error: r.error ?? null })
  }
  return NextResponse.json({ ok: true, properties: out.length, results: out })
}
