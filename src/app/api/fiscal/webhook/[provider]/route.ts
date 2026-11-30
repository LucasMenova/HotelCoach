/**
 * POST /api/fiscal/webhook/[provider]   provider = focus_nfe | plugnotas
 *
 * Rota pública chamada pelo emissor quando uma nota muda de status.
 * Nunca confia no payload: usa só a referência (ref / idIntegracao / id)
 * para achar a nota e reconsulta o emissor com as credenciais do hotel
 * dono da nota (service role restrito àquela nota). Responde 200 rápido,
 * como os provedores recomendam, para evitar tempestade de reenvios.
 *
 * Cadastro do webhook:
 *   Focus NFe → POST /v2/hooks { cnpj, event: 'nfse', url: <origem>/api/fiscal/webhook/focus_nfe }
 *   PlugNotas → POST /webhook   { url: <origem>/api/fiscal/webhook/plugnotas, method: 'POST' }
 */
import { NextRequest, NextResponse } from 'next/server'
import { handleFiscalWebhook } from '@/lib/integrations/fiscal/service.server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const PROVIDERS = new Set(['focus_nfe', 'plugnotas'])

export async function POST(request: NextRequest, { params }: { params: { provider: string } }) {
  if (!PROVIDERS.has(params.provider)) return NextResponse.json({ ok: false, error: 'unknown_provider' }, { status: 404 })
  let payload: unknown = null
  const raw = await request.text()
  try {
    payload = raw ? JSON.parse(raw) : null
  } catch {
    payload = Object.fromEntries(new URLSearchParams(raw))
  }
  try {
    const res = await handleFiscalWebhook(params.provider, payload)
    return NextResponse.json({ ok: true, handled: res.handled })
  } catch (err) {
    console.error('[fiscal] webhook failed', err)
    return NextResponse.json({ ok: true, handled: false })
  }
}
