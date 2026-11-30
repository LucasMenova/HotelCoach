// Generate a 150-word executive narrative about a property's month from a
// pre-aggregated context blob. The frontend hands us numbers it already
// computed; we just turn them into prose Roberto can read in 30s.
//
// Why we don't aggregate server-side: the data context the client already
// has is authoritative (RLS-scoped) and shipping it back across the wire
// would just duplicate the query. The narrative is the only thing Claude
// needs to add.
import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { createSupabaseServerClient } from '@/lib/supabase-server'

const client = new Anthropic()

type DigestContext = {
  totalSpent: number
  opex: number
  capex: number
  staff: number
  events: number
  momPct: number | null
  budget: number
  topExpenses: Array<{ desc: string; amount: number; cat: string }>
  byCategory: Array<{ category: string; value: number; pct: number }>
  eventsHeld: number
  propertyName?: string
}

function buildPrompt(month: string, ctx: DigestContext): string {
  const fmt = (n: number) => `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
  const lines: string[] = []
  lines.push(`Casa: ${ctx.propertyName ?? 'Residência'}`)
  lines.push(`Mês: ${month}`)
  lines.push(`Total gasto: ${fmt(ctx.totalSpent)} (${ctx.budget > 0 ? Math.round((ctx.totalSpent / ctx.budget) * 100) : 0}% do orçamento ${fmt(ctx.budget)})`)
  if (ctx.momPct !== null) lines.push(`Δ vs mês anterior: ${ctx.momPct > 0 ? '+' : ''}${ctx.momPct.toFixed(1)}%`)
  lines.push(`OPEX: ${fmt(ctx.opex)} · CAPEX: ${fmt(ctx.capex)} · Folha: ${fmt(ctx.staff)} · Eventos: ${fmt(ctx.events)} (${ctx.eventsHeld} realizados)`)
  lines.push('Top despesas:')
  for (const e of ctx.topExpenses.slice(0, 5)) {
    lines.push(`  · ${e.desc} (${e.cat}) ${fmt(e.amount)}`)
  }
  lines.push('Top categorias:')
  for (const c of ctx.byCategory.slice(0, 5)) {
    lines.push(`  · ${c.category}: ${fmt(c.value)} (${c.pct.toFixed(0)}%)`)
  }
  return lines.join('\n')
}

const SYSTEM = `Você é a Nanda, concierge IA do Mobius Hotel — sistema operacional de hotéis boutique.

Escreva uma narrativa executiva de exatamente 3 parágrafos (entre 130 e 180 palavras) sobre o mês da residência, em português brasileiro:

PARÁGRAFO 1 — Saúde financeira em uma frase: total gasto, % do orçamento, e direção (controlado / atenção / alerta). Sem floreios.

PARÁGRAFO 2 — Onde o dinheiro foi: cite as 2-3 categorias mais relevantes com valores arredondados (sem centavos). Se tem CAPEX significativo, explique brevemente o investimento.

PARÁGRAFO 3 — Sinais e ação: aponte 1 risco (categoria estourando, mudança brusca vs mês anterior, ou nada se está tudo bem) e 1 ação concreta sugerida (renegociar fornecedor X, revisar contrato Y, antecipar pagamento Z). Termine com uma frase curta de fechamento.

Voz Mobius: calmo, preciso, pessoal (chame o proprietário pelo primeiro nome se souber, senão omita), disciplinado. Sem exclamações, sem emojis, sem markdown. Números em formato BRL (R$ 386 mil, não R$ 386.000,00).`

export async function POST(req: NextRequest) {
  // Auth gate — sem isto a rota é um proxy LLM aberto (DoS de custo + prompt injection).
  const supabase = createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  let body: { propertyId?: string; month?: string; context?: DigestContext } = {}
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const { propertyId, month } = body
  if (!propertyId || !month || !body.context) {
    return NextResponse.json({ error: 'Missing propertyId, month or context' }, { status: 400 })
  }
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(month)) {
    return NextResponse.json({ error: 'Invalid month' }, { status: 400 })
  }

  // Só owner/manager do hotel pedido (antes: qualquer usuário logado de
  // qualquer hotel usava a chave da plataforma).
  const { data: role } = await supabase.rpc('user_role_for', { p_property_id: propertyId })
  if (role !== 'owner' && role !== 'manager') {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 })
  }

  try {
    const userPrompt = buildPrompt(month, sanitizeContext(body.context))
    const resp = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 600,
      system: SYSTEM,
      messages: [{ role: 'user', content: userPrompt }],
    })

    const block = resp.content.find(b => b.type === 'text')
    const narrative = block && 'text' in block ? block.text.trim() : ''

    if (!narrative) {
      return NextResponse.json({ error: 'Empty response from model' }, { status: 502 })
    }

    return NextResponse.json({
      narrative,
      usage: {
        input_tokens: resp.usage.input_tokens,
        output_tokens: resp.usage.output_tokens,
      },
    })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Unknown error'
    console.error('[digest-narrative] error:', msg)
    return NextResponse.json({ error: 'Não foi possível gerar a narrativa. Tente de novo em um momento.' }, { status: 500 })
  }
}

// O contexto vem do browser e vira prompt: números viram número, textos são
// cortados e listas limitadas (custo e injeção de instrução).
function sanitizeContext(raw: unknown): DigestContext {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const txt = (v: unknown, max = 80) => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').slice(0, max) : '')
  const arr = (v: unknown) => (Array.isArray(v) ? v.slice(0, 5) : []) as Record<string, unknown>[]
  return {
    totalSpent: num(c.totalSpent),
    opex: num(c.opex),
    capex: num(c.capex),
    staff: num(c.staff),
    events: num(c.events),
    momPct: typeof c.momPct === 'number' && Number.isFinite(c.momPct) ? c.momPct : null,
    budget: num(c.budget),
    topExpenses: arr(c.topExpenses).map((e) => ({ desc: txt(e.desc), amount: num(e.amount), cat: txt(e.cat, 40) })),
    byCategory: arr(c.byCategory).map((e) => ({ category: txt(e.category, 40), value: num(e.value), pct: num(e.pct) })),
    eventsHeld: num(c.eventsHeld),
    propertyName: txt(c.propertyName, 80) || undefined,
  }
}
