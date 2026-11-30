'use client'

/**
 * CrmPulseCard — pulso de hóspedes para o painel do gerente (/manager):
 * fidelidade (membros, passivo de pontos, resgates a entregar), CRM
 * (campeões, em risco, aptos a marketing) e LGPD (pedidos em aberto e prazo).
 *
 * Backend: crm_dashboard_pulse (migration 112). O bloco LGPD só aparece
 * para owner/manager (a RPC devolve null para os demais).
 */

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { Award, ChevronRight, FileLock, Target } from 'lucide-react'
import { CountUp } from '@/components/fx/Motion'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import { fmtBRL, fmtDate, fmtInt } from '@/lib/crm/labels'

type Pulse = {
  loyalty: { members: number; points_outstanding: number; liability_brl: number; redemptions_open: number }
  crm: { champions: number; at_risk: number; guests: number; marketing_eligible: number }
  privacy: { open: number; due_soon: number; overdue: number; next_due_at: string | null } | null
}

export function CrmPulseCard({ className }: { className?: string }) {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id
  const [loading, setLoading] = useState(true)
  const [p, setP] = useState<Pulse | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('crm_dashboard_pulse', { p_property_id: propertyId })
      if (!error && data) setP(data as Pulse)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  if (loading) return <div className={cn('h-48 rounded-[20px] skeleton-shimmer', className)} />
  if (!p) return null

  const pv = p.privacy
  return (
    <section className={cn('card-luxury p-5 space-y-4', className)}>
      <p className="kicker">{tt('crmPulse.kicker', 'Hóspedes')}</p>
      <div className={cn('grid gap-3', pv ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
        <Block href="/manager/loyalty" icon={<Award size={14} strokeWidth={1.5} />} title={tt('crmPulse.loyalty', 'Fidelidade')}
          value={p.loyalty.members} unit={tt('crmPulse.members', 'membros')}
          meta={`${fmtBRL(p.loyalty.liability_brl)} ${tt('crmPulse.liability', 'em pontos')}${p.loyalty.redemptions_open ? ` · ${p.loyalty.redemptions_open} ${tt('crmPulse.toDeliver', 'a entregar')}` : ''}`} />
        <Block href="/manager/segments" icon={<Target size={14} strokeWidth={1.5} />} title={tt('crmPulse.crm', 'Segmentos')}
          value={p.crm.champions} unit={tt('crmPulse.champions', 'campeões')}
          meta={`${fmtInt(p.crm.at_risk)} ${tt('crmPulse.atRisk', 'em risco')} · ${fmtInt(p.crm.marketing_eligible)} ${tt('crmPulse.eligible', 'aptos a marketing')}`} />
        {pv ? (
          <Block href="/manager/privacy-requests" icon={<FileLock size={14} strokeWidth={1.5} />} title="LGPD"
            value={pv.open} unit={tt('crmPulse.open', 'em aberto')}
            tone={pv.overdue > 0 ? 'alert' : pv.due_soon > 0 ? 'attention' : undefined}
            meta={pv.overdue > 0
              ? `${pv.overdue} ${tt('crmPulse.overdue', 'fora do prazo')}`
              : pv.next_due_at ? `${tt('crmPulse.nextDue', 'próximo prazo')} · ${fmtDate(pv.next_due_at)}` : tt('crmPulse.nothing', 'nada requer você')} />
        ) : null}
      </div>
    </section>
  )
}

function Block({ href, icon, title, value, unit, meta, tone }: {
  href: string; icon: React.ReactNode; title: string; value: number; unit: string; meta: string; tone?: 'alert' | 'attention'
}) {
  return (
    <Link href={href} className={cn('glass-subtle px-4 py-3.5 group transition duration-domus-fast ease-domus',
      tone === 'alert' && 'ring-1 ring-status-alert-border', tone === 'attention' && 'ring-1 ring-status-attention-border')}>
      <div className="flex items-center gap-1.5 text-ink-400">
        {icon}<span className="mono-label">{title}</span>
        <ChevronRight size={12} strokeWidth={1.5} className="ml-auto opacity-0 group-hover:opacity-100 transition-opacity" />
      </div>
      <p className="font-display text-[28px] leading-none text-ink-700 mt-2 tabular-nums">
        <CountUp value={value} /> <span className="text-sm font-sans text-ink-400">{unit}</span>
      </p>
      <p className={cn('text-xs mt-1.5 truncate', tone === 'alert' ? 'text-status-alert-text' : tone === 'attention' ? 'text-status-attention-text' : 'text-ink-400')}>{meta}</p>
    </Link>
  )
}

export default CrmPulseCard
