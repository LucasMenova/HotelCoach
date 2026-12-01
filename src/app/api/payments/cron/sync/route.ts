/**
 * GET /api/payments/cron/sync — rede de segurança dos pagamentos.
 *
 * Expira cobranças de demonstração vencidas e relê no provedor as cobranças
 * reais abertas (webhook perdido). Sugestão de agenda no vercel.json:
 *   { "path": "/api/payments/cron/sync", "schedule": "*\/30 * * * *" }
 *
 * Auth: Vercel Cron envia Authorization: Bearer <CRON_SECRET>. Fail closed.
 */
import { NextResponse } from 'next/server'
import { syncOpenPayments } from '@/lib/integrations/payments/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ ok: false, error: 'cron_misconfigured' }, { status: 503 })
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }
  try {
    const summary = await syncOpenPayments()
    return NextResponse.json({ ok: true, ...summary })
  } catch {
    return NextResponse.json({ ok: false, error: 'sync_failed' }, { status: 500 })
  }
}
