/**
 * GET /api/cron/myallocator-sync
 *
 * Legado: mantido para agendamentos antigos. Faz o mesmo que
 * /api/cron/channels-ari restrito ao MyAllocator (fila + push completo),
 * pelo mesmo motor de sincronização.
 *
 * Auth: Authorization: Bearer <CRON_SECRET>. Sem segredo configurado, recusa.
 */
import { NextRequest, NextResponse } from 'next/server'
import { listManagerConnections } from '@/lib/integrations/channels'
import { pushAri } from '@/lib/integrations/channels/sync.server'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ ok: false, error: 'cron_misconfigured' }, { status: 503 })
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }

  const conns = await listManagerConnections({ vendor: 'myallocator' })
  const results = []
  for (const conn of conns) results.push(await pushAri(conn, { kind: 'ari_update_cron' }))
  return NextResponse.json({
    ok: true,
    processed: results.length,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  })
}
