'use client'

/**
 * Card compacto de upsell para o dashboard do gerente (/manager):
 * receita 30d, conversão do portal e pedidos aguardando aprovação.
 * Uso: <UpsellPulseCard propertyId={currentProperty.id} />
 * Dados: RPC upsell_dashboard (migration 108).
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Hourglass, Sparkles } from 'lucide-react'
import { CountUp } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { brl, type UpsellDashboard } from '@/lib/stay/types'

export function UpsellPulseCard({ propertyId, className }: { propertyId: string | undefined; className?: string }) {
  const { tt } = useTheme()
  const [loading, setLoading] = useState(true)
  const [d, setD] = useState<UpsellDashboard | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('upsell_dashboard', { p_property_id: propertyId, p_days: 30 })
      if (!error && data) setD(data as UpsellDashboard)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  useEffect(() => {
    void load()
  }, [load])

  if (loading && !d) return <div className={cn('h-36 rounded-[20px] skeleton-shimmer', className)} />
  if (!d) return null

  return (
    <Link href="/manager/upsell" className={cn('card-luxury group block p-5', className)}>
      <div className="flex items-center justify-between">
        <span className="kicker inline-flex items-center gap-1.5">
          <Sparkles size={13} strokeWidth={1.5} className="text-sage-500" />
          {tt('upsellPulse.title', 'Upsell · 30 dias')}
        </span>
        <ArrowUpRight size={14} strokeWidth={1.5} className="text-ink-300 transition group-hover:text-ink-700" />
      </div>
      <CountUp
        value={Number(d.revenue)}
        format={(n) => brl(n)}
        className="mt-3 block font-display text-[30px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums"
      />
      <p className="mt-2 text-[11.5px] text-ink-400">
        {d.orders_sold} {tt('upsellPulse.sold', 'vendidos')} · {Number(d.conversion_rate).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%{' '}
        {tt('upsellPulse.conversion', 'de conversão do portal')}
      </p>
      {d.pending_approval > 0 ? (
        <p className="mt-2 inline-flex items-center gap-1.5 text-[11.5px] text-clay-500">
          <Hourglass size={12} strokeWidth={1.5} />
          {d.pending_approval} {tt('upsellPulse.pending', 'aguardam aprovação')}
        </p>
      ) : null}
    </Link>
  )
}
