/**
 * GET /api/push/vapid-public-key — entrega chave pública VAPID pro client
 * conseguir gerar uma push subscription.
 *
 * STUB — Sprint 4B. Quando ligado, lê de NEXT_PUBLIC_VAPID_PUBLIC_KEY.
 * Geração: `npx web-push generate-vapid-keys` → guarda priv em segredo,
 * pub aqui exposto.
 */
import { NextResponse } from 'next/server'

// API route — sempre dinâmica (lê secret/DB em runtime; não prerenderiza no build).
export const dynamic = 'force-dynamic'

export async function GET() {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  if (!key) {
    return NextResponse.json(
      { ok: false, error: 'vapid_not_configured' },
      { status: 501 },
    )
  }
  return NextResponse.json({ ok: true, publicKey: key })
}
