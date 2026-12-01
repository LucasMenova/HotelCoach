/**
 * GET /api/fiscal/cron/sync — consulta no emissor as notas em processamento
 * (NFS-e aguardando prefeitura, NFC-e/cancelamentos assíncronos). Rede de
 * segurança para hotéis que não cadastraram o webhook no emissor.
 *
 * Sugestão de agenda (vercel.json): a cada 15 minutos — "*\/15 * * * *".
 * Auth: Vercel Cron envia Authorization: Bearer <CRON_SECRET>. Fail closed.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/supabase'
import { syncInvoice } from '@/lib/integrations/fiscal/service.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const BATCH = 40

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'cron_misconfigured' }, { status: 503 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const svc = getServiceClient()
  const { data, error } = await svc
    .from('fiscal_invoices')
    .select('id')
    .in('provider_status', ['processing', 'cancel_processing'])
    .eq('simulated', false)
    .gte('updated_at', new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString())
    .order('updated_at', { ascending: true })
    .limit(BATCH)
  if (error) return NextResponse.json({ ok: false, error: 'query_failed' }, { status: 500 })

  const summary = { checked: 0, changed: 0, failed: 0 }
  for (const row of data ?? []) {
    try {
      const out = await syncInvoice(row.id as string)
      summary.checked += 1
      if (out.providerStatus !== 'processing' && out.providerStatus !== 'cancel_processing') summary.changed += 1
    } catch (err) {
      summary.failed += 1
      console.error('[fiscal-cron] sync failed', row.id, err)
    }
  }
  return NextResponse.json({ ok: true, ...summary })
}
