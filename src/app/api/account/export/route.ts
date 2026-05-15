/**
 * POST /api/account/export — exporta todos os dados do titular em JSON.
 *
 * Cobre o direito de portabilidade (Art. 18 II LGPD). Chama a função
 * SECURITY DEFINER `export_user_data(uuid)` que valida que o caller é
 * o próprio titular e retorna profile + memberships + messages +
 * notifications em formato estruturado.
 *
 * Resposta:
 *   200 — body = JSON com dados + Content-Disposition pra download
 *   401 — não autenticado
 *   500 — erro interno
 */
import { NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST() {
  const supabase = createSupabaseServerClient()

  // 1. Autenticação — quem está pedindo o export?
  const { data: { user }, error: authErr } = await supabase.auth.getUser()
  if (authErr || !user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  // 2. Chama a RPC que faz o agregado server-side
  const { data, error } = await supabase.rpc('export_user_data', {
    p_user_id: user.id,
  })

  if (error) {
    console.error('[/api/account/export]', error)
    return NextResponse.json(
      { error: 'export_failed', detail: error.message },
      { status: 500 },
    )
  }

  // 3. Retorna como JSON com header pra download
  const filename = `domus-meus-dados-${new Date().toISOString().slice(0, 10)}.json`
  return new NextResponse(JSON.stringify(data, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}
