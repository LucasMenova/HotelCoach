/**
 * GET /api/inbox/status?property_id=… — estado dos canais de mensageria e da
 * IA para a inbox (sem segredos): quais canais enviam de verdade e quais
 * estão em modo demonstração, e se "Sugerir resposta" está disponível.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { getMessagingStatus } from '@/lib/integrations/messaging/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const propertyId = req.nextUrl.searchParams.get('property_id')
  if (!propertyId) return NextResponse.json({ error: 'invalid_request' }, { status: 400 })

  const supabase = createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 })

  // Checagem de papel na propriedade (owner/manager/staff).
  const { error } = await supabase.rpc('inbox_send_context', { p_property_id: propertyId })
  if (error) return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  try {
    return NextResponse.json(await getMessagingStatus(propertyId))
  } catch {
    // Sem service key no servidor: tudo em demonstração, IA só com chave da plataforma.
    return NextResponse.json({
      channels: {
        whatsapp: { live: false, provider: null, status: null },
        email: { live: false, provider: null, status: null },
        sms: { live: false, provider: null, status: null },
      },
      ai: { available: !!process.env.ANTHROPIC_API_KEY },
    })
  }
}
