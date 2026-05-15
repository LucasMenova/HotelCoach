/**
 * POST /api/account/delete — anonimiza a conta do titular (Art. 18 IV LGPD).
 *
 * Fluxo:
 *   1. Valida que caller está autenticado
 *   2. Recebe { email, confirmation } no body
 *      - email deve bater com user.email (proteção contra apertar errado)
 *      - confirmation deve ser exatamente "EXCLUIR MINHA CONTA"
 *   3. Chama anonymize_profile(uuid) via RPC
 *      - Bloqueia se sole owner (transferir ownership primeiro)
 *      - Hard-deleta wellness_sessions (sensível Art. 11)
 *      - Anonimiza profile + messages + notifications
 *   4. Faz signOut da sessão atual (cookie expira)
 *   5. Retorna 200 com instrução de redirect pro login
 *
 * Resposta:
 *   200 — { ok: true, anonymized_at }
 *   400 — confirmação inválida
 *   401 — não autenticado
 *   409 — sole owner (proteção)
 *   500 — erro interno
 */
import { NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CONFIRMATION_PHRASE = 'EXCLUIR MINHA CONTA'

export async function POST(req: Request) {
  const supabase = createSupabaseServerClient()

  // 1. Auth
  const { data: { user }, error: authErr } = await supabase.auth.getUser()
  if (authErr || !user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  // 2. Validação do body
  let body: { email?: string; confirmation?: string }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 })
  }

  if (!body.email || body.email.toLowerCase().trim() !== (user.email || '').toLowerCase()) {
    return NextResponse.json(
      { error: 'email_mismatch', detail: 'Email não bate com o usuário logado.' },
      { status: 400 },
    )
  }

  if (!body.confirmation || body.confirmation !== CONFIRMATION_PHRASE) {
    return NextResponse.json(
      {
        error: 'confirmation_mismatch',
        detail: `Digite exatamente: ${CONFIRMATION_PHRASE}`,
      },
      { status: 400 },
    )
  }

  // 3. Chama a RPC
  const { data, error } = await supabase.rpc('anonymize_profile', {
    p_user_id: user.id,
  })

  if (error) {
    console.error('[/api/account/delete]', error)
    // Mensagem específica pra sole owner
    if (error.message?.includes('sole owner')) {
      return NextResponse.json(
        {
          error: 'sole_owner',
          detail: 'Você é o único owner de uma ou mais propriedades. Transfira a propriedade antes de excluir a conta.',
        },
        { status: 409 },
      )
    }
    return NextResponse.json(
      { error: 'anonymize_failed', detail: error.message },
      { status: 500 },
    )
  }

  // 4. Sign out — cookie expira na resposta
  await supabase.auth.signOut()

  return NextResponse.json({
    ok: true,
    anonymized_at: data?.anonymized_at,
    redirect: '/login?goodbye=1',
  })
}
