/**
 * GET /api/cron/channels-reconcile  (Vercel Cron, de hora em hora)
 *
 * Reconciliação de reservas com cada channel manager conectado: busca as
 * reservas/revisões das últimas 48 h (MyAllocator bookingList, Channex feed
 * de revisões não confirmadas), grava via channel_ingest_booking
 * (idempotente) e confirma ao provedor. Recupera entregas perdidas do
 * webhook e reservas que chegaram antes do mapeamento do quarto.
 *
 * Auth: Authorization: Bearer <CRON_SECRET>. Sem segredo configurado, recusa.
 */
import { NextRequest, NextResponse } from 'next/server'
import { listManagerConnections } from '@/lib/integrations/channels'
import { reconcile } from '@/lib/integrations/channels/sync.server'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ ok: false, error: 'cron_misconfigured' }, { status: 503 })
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }

  const results = []
  for (const conn of await listManagerConnections()) {
    results.push(await reconcile(conn))
  }
  return NextResponse.json({
    ok: true,
    processed: results.length,
    failed: results.filter((r) => !r.ok).length,
    bookings: results.reduce((s, r) => s + (r.bookings ?? 0), 0),
    created: results.reduce((s, r) => s + (r.created ?? 0), 0),
    overbooked: results.reduce((s, r) => s + (r.overbooked ?? 0), 0),
  })
}
