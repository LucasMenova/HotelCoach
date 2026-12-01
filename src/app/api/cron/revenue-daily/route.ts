// Cron diário de revenue + IA — sugestão de agenda: 08:41 UTC (≈ 05:41 BRT).
//
// Para cada hotel ativo:
//   1. Coleta do comp set pelo provedor de rate shopping, se houver um
//      automático conectado (src/lib/revenue/rate-shopping.server.ts).
//   2. Gera as recomendações do RMS (_rev_rms_generate). Em modo autopilot
//      aplica só o que passa nos guarda-corpos; o resto fica pendente.
//   3. Escreve o resumo diário do gerente (Claude com a chave do hotel ou
//      da plataforma; sem chave, texto determinístico).
//
// Auth: Vercel Cron envia Authorization: Bearer <CRON_SECRET>.
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { noStoreFetch } from '@/lib/supabase'
import { getPropertyIntegration } from '@/lib/integrations/credentials.server'
import { fetchProviderRates } from '@/lib/revenue/rate-shopping.server'
import { resolveAnthropicKey, todayBR } from '@/lib/ai/anthropic.server'
import { writeBrief } from '@/lib/ai/brief.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || ''

type PropertyResult = {
  property_id: string
  provider_rates?: number | string
  rms?: unknown
  brief?: string
  error?: string
}

function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  if (!SERVICE_ROLE_KEY) return NextResponse.json({ error: 'service key ausente' }, { status: 500 })
  // no-store: rota GET-only — sem isto o Next 14 guarda as RPCs no Data Cache (QA 2026-12)
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false }, global: { fetch: noStoreFetch } })

  const only = req.nextUrl.searchParams.get('property')
  let q = svc.from('properties').select('id').eq('status', 'active')
  if (only) q = q.eq('id', only)
  const { data: props, error } = await q
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const today = todayBR()
  const results: PropertyResult[] = []

  for (const p of props ?? []) {
    const r: PropertyResult = { property_id: p.id as string }
    try {
      // 1. Provedor de rate shopping (se automático e conectado).
      try {
        const integ = await getPropertyIntegration(r.property_id, 'rate_shopping')
        if (integ && integ.status !== 'disconnected') {
          const fetched = await fetchProviderRates(integ, today, addDays(today, 45))
          if (fetched && fetched.rows.length) {
            const { data } = await svc.rpc('_rev_comp_rates_import', {
              p_property_id: r.property_id,
              p_rows: fetched.rows,
              p_source: 'provider',
              p_actor: `provider:${fetched.adapter}`,
            })
            r.provider_rates = (data as { inserted?: number } | null)?.inserted ?? 0
          }
        }
      } catch (e) {
        r.provider_rates = `erro: ${e instanceof Error ? e.message.slice(0, 120) : 'falha'}`
      }

      // 2. RMS.
      const { data: rms, error: rmsErr } = await svc.rpc('_rev_rms_generate', {
        p_property_id: r.property_id,
        p_horizon: null,
        p_trigger: 'cron',
        p_actor: 'cron',
      })
      r.rms = rmsErr ? `erro: ${rmsErr.message}` : rms

      // 3. Resumo diário.
      const { data: facts } = await svc.rpc('_ai_brief_facts', { p_property_id: r.property_id, p_date: today })
      if (facts) {
        const key = await resolveAnthropicKey(r.property_id)
        const brief = await writeBrief(key?.apiKey ?? null, facts as Record<string, unknown>)
        await svc.rpc('_ai_daily_brief_store', {
          p_property_id: r.property_id,
          p_date: today,
          p_content: brief.text,
          p_facts: facts,
          p_model: brief.model,
          p_generated_by: 'cron',
          p_key_source: brief.fromAi ? key?.source ?? null : 'template',
          p_input: brief.inputTokens,
          p_output: brief.outputTokens,
        })
        r.brief = brief.model
      }
    } catch (e) {
      r.error = e instanceof Error ? e.message.slice(0, 200) : 'falha'
    }
    results.push(r)
  }

  return NextResponse.json({ ok: true, date: today, properties: results.length, results })
}
