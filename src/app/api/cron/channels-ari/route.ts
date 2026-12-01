/**
 * GET /api/cron/channels-ari  (Vercel Cron, a cada 5 minutos)
 *
 * 1. Processa a fila channel_sync_requests (kill switch, reservas novas,
 *    bloqueios, tarifas, botão Sincronizar) — um push por conexão.
 * 2. Push completo (hoje + 365 dias) das conexões sem push bem-sucedido há
 *    mais de 55 minutos, para corrigir qualquer divergência.
 *
 * Auth: Authorization: Bearer <CRON_SECRET>. Sem segredo configurado, recusa.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { listManagerConnections } from '@/lib/integrations/channels'
import { processQueue, pushAri } from '@/lib/integrations/channels/sync.server'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ ok: false, error: 'cron_misconfigured' }, { status: 503 })
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }

  const queued = await processQueue({ limit: 100 })

  const svc = getServiceClient()
  const cutoff = new Date(Date.now() - 55 * 60 * 1000).toISOString()
  const full = []
  for (const conn of await listManagerConnections()) {
    if (queued.some((o) => o.connectionId === conn.id && o.kind === 'ari' && o.ok)) continue
    const { data: recent } = await svc
      .from('channel_sync_log')
      .select('id')
      .eq('connection_id', conn.id)
      .eq('direction', 'push')
      .in('status', ['ok', 'partial'])
      .gte('created_at', cutoff)
      .limit(1)
    if (recent && recent.length > 0) continue
    full.push(await pushAri(conn, { kind: 'ari_update_cron' }))
  }

  return NextResponse.json({
    ok: true,
    queue: { processed: queued.length, failed: queued.filter((o) => !o.ok).length },
    full: { processed: full.length, failed: full.filter((o) => !o.ok).length },
  })
}
