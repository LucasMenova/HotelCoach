'use client'

/**
 * Faixa discreta do RMS para /manager/yield e /manager/rates: quantas
 * recomendações explicadas aguardam, alertas de paridade e o modo, com
 * atalho para a Central de receita. Some se não houver dados.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, Bot, Sparkles } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import type { RmsSummary } from '@/lib/revenue/types'

export function RmsInlineStrip({ propertyId, context }: { propertyId?: string; context: 'yield' | 'rates' }) {
  const { tt } = useTheme()
  const [s, setS] = useState<RmsSummary | null>(null)

  useEffect(() => {
    if (!propertyId) return
    let alive = true
    supabase.rpc('rev_rms_summary', { p_property_id: propertyId }).then(({ data, error }) => {
      if (alive && !error && data) setS(data as RmsSummary)
    })
    return () => {
      alive = false
    }
  }, [propertyId])

  if (!s || (!s.pending && !s.parity_open && !s.last_run_at)) return null

  const lead =
    context === 'yield'
      ? tt('rev.strip.yield', 'Recomendações explicadas, com comp set, ano anterior e feriados, estão na Central de receita.')
      : tt('rev.strip.rates', 'O RMS grava nestas mesmas tarifas, preservando a diferença entre planos.')

  return (
    <div className="glass-subtle rounded-[14px] px-4 py-3 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
      <div className="flex items-start gap-2.5 min-w-0">
        {s.mode === 'autopilot' ? (
          <Bot size={15} strokeWidth={1.5} className="text-sage-600 mt-0.5 shrink-0" />
        ) : (
          <Sparkles size={15} strokeWidth={1.5} className="text-sage-600 mt-0.5 shrink-0" />
        )}
        <div className="min-w-0">
          <p className="text-[13px] text-ink-700">
            <span className="font-mono tabular-nums">{s.pending_14d}</span> {tt('rev.strip.pending', 'recomendações nos próximos 14 dias')}
            {s.parity_open > 0 && (
              <>
                {' · '}
                <span className="font-mono tabular-nums">{s.parity_open}</span> {tt('rev.strip.parity', 'alertas de paridade')}
              </>
            )}
            {' · '}
            {s.mode === 'autopilot' ? tt('rev.set.autopilot', 'Autopilot') : tt('rev.set.manual', 'Manual')}
          </p>
          <p className="text-[11.5px] text-ink-400">{lead}</p>
        </div>
      </div>
      <Link
        href="/manager/revenue"
        className="inline-flex items-center gap-1 text-xs text-sage-600 hover:text-sage-700 whitespace-nowrap transition-colors duration-mh-fast group"
      >
        {tt('rev.strip.open', 'Abrir Central de receita')}
        <ArrowRight size={12} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:translate-x-0.5" />
      </Link>
    </div>
  )
}
