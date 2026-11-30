/**
 * POST /api/integrations/test  { property_id, kind }
 *
 * Testa a conexão de uma integração do hotel com as credenciais salvas e
 * atualiza o status (connected / error / pending). Exige usuário
 * autenticado com acesso à propriedade (integration_list lança 42501 se não).
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getPropertyIntegration, setIntegrationStatus } from '@/lib/integrations/credentials.server'
import { checkIntegration } from '@/lib/integrations/health.server'
import { getKindSpec, type IntegrationKind } from '@/lib/integrations/registry'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  let body: { property_id?: string; kind?: IntegrationKind } = {}
  try {
    body = await request.json()
  } catch {
    /* corpo inválido */
  }
  if (!body.property_id || !body.kind || !getKindSpec(body.kind)) {
    return NextResponse.json({ ok: false, error: 'invalid_request' }, { status: 400 })
  }

  const cookieStore = cookies()
  const auth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const {
    data: { user },
  } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 })

  // Testar a conexão usa os segredos do hotel: só owner/manager.
  const { data: role, error: accessErr } = await auth.rpc('user_role_for', { p_property_id: body.property_id })
  if (accessErr || (role !== 'owner' && role !== 'manager')) {
    return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })
  }

  const integration = await getPropertyIntegration(body.property_id, body.kind)
  if (!integration) return NextResponse.json({ ok: false, error: 'not_configured' }, { status: 404 })

  const result = await checkIntegration(integration)
  if (result.ok === true) {
    await setIntegrationStatus(body.property_id, body.kind, 'connected', null)
    return NextResponse.json({ ok: true, status: 'connected', detail: result.detail ?? null })
  }
  if (result.ok === 'manual') {
    await setIntegrationStatus(body.property_id, body.kind, 'pending', null)
    return NextResponse.json({ ok: true, status: 'pending', detail: result.detail })
  }
  await setIntegrationStatus(body.property_id, body.kind, 'error', result.error)
  return NextResponse.json({ ok: false, status: 'error', error: result.error }, { status: 200 })
}
