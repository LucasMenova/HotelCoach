/**
 * GET /api/integrations/omie/cron — sincronização automática com o Omie
 * para hotéis com omie_auto_sync ligado, fora do dry-run e com credenciais
 * (accounting_sync_properties). Enfileira os últimos 7 dias e processa a fila
 * (inclui retentativas vencidas).
 *
 * Sugestão de agenda (vercel.json): a cada hora — "17 * * * *".
 * Auth: Vercel Cron envia Authorization: Bearer <CRON_SECRET>. Fail closed.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { processOmieQueue } from '@/lib/integrations/accounting/omie'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'cron_misconfigured' }, { status: 503 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const svc = getServiceClient()
  const { data, error } = await svc.rpc('accounting_sync_properties')
  if (error) return NextResponse.json({ ok: false, error: 'query_failed' }, { status: 500 })
  const ids = (Array.isArray(data) ? data : []) as string[]
  const to = new Date().toISOString().slice(0, 10)
  const from = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10)

  const results: Record<string, unknown> = {}
  for (const id of ids.slice(0, 20)) {
    try {
      await svc.rpc('omie_sync_enqueue', { p_property_id: id, p_from: from, p_to: to })
      const out = await processOmieQueue(id, { dryRun: false, limit: 80 })
      results[id] = { done: out.done, errors: out.errors, deferred: out.deferred }
    } catch (err) {
      console.error('[omie-cron] failed', id, err)
      results[id] = { failed: true }
    }
  }
  return NextResponse.json({ ok: true, properties: ids.length, results })
}
