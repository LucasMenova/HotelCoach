// GET /api/ai/status?propertyId=… — a IA está disponível para este hotel?
// Usado pelas telas para decidir entre o copiloto e o estado vazio.
// Nunca devolve a chave; só a origem (hotel | plataforma).
import { NextRequest, NextResponse } from 'next/server'
import { requirePropertyManager } from '@/lib/ai/route-auth.server'
import { AI_MODEL, resolveAnthropicKey } from '@/lib/ai/anthropic.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const propertyId = req.nextUrl.searchParams.get('propertyId')
  const auth = await requirePropertyManager(propertyId)
  if (!auth.ok) return auth.response
  const key = await resolveAnthropicKey(propertyId as string)
  return NextResponse.json({
    available: !!key,
    source: key?.source ?? null,
    model: key ? AI_MODEL : null,
  })
}
