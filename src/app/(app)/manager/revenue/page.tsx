'use client'

/**
 * Central de receita — RMS explicado, comp set, paridade, calendário de
 * demanda, guarda-corpos do autopilot, trilha de preços e distribuição
 * para assistentes de IA (MCP). Migration 119.
 *
 * Integra com /manager/yield (heurística antiga, continua lá) e
 * /manager/rates (o RMS grava nas mesmas tarifas, preservando o spread
 * entre planos). A aba vai na URL (?tab=) sem useSearchParams.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, Bot, Building2, CalendarDays, History, LineChart, Scale, Settings2, Sparkles, Tag } from 'lucide-react'
import Header from '@/components/layout/Header'
import { Reveal } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'
import type { RmsSummary } from '@/lib/revenue/types'
import { KpiTile, SEG_BTN, SEG_OFF, SEG_ON, formatDateTime } from '@/components/revenue/ui'
import { RmsRecommendations } from '@/components/revenue/RmsRecommendations'
import { CompSetPanel } from '@/components/revenue/CompSetPanel'
import { ParityPanel } from '@/components/revenue/ParityPanel'
import { CalendarPanel } from '@/components/revenue/CalendarPanel'
import { RmsSettingsPanel } from '@/components/revenue/RmsSettingsPanel'
import { RmsAuditPanel } from '@/components/revenue/RmsAuditPanel'
import { McpPanel } from '@/components/revenue/McpPanel'

const TABS = ['rms', 'compset', 'parity', 'calendar', 'settings', 'audit', 'mcp'] as const
type Tab = (typeof TABS)[number]

export default function RevenuePage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { isOwner, isManager } = useAuth()
  const propertyId = currentProperty?.id
  const canManage = isOwner || isManager

  const [tab, setTab] = useState<Tab>('rms')
  const [loading, setLoading] = useState(true)
  const [summary, setSummary] = useState<RmsSummary | null>(null)

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as Tab | null
    if (t && TABS.includes(t)) setTab(t)
  }, [])

  const changeTab = (t: Tab) => {
    setTab(t)
    const url = new URL(window.location.href)
    url.searchParams.set('tab', t)
    window.history.replaceState(null, '', url.toString())
  }

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('rev_rms_summary', { p_property_id: propertyId })
      if (!error) setSummary(data as RmsSummary)
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const refreshSummary = useCallback(() => {
    if (!propertyId) return
    supabase.rpc('rev_rms_summary', { p_property_id: propertyId }).then(({ data, error }) => {
      if (!error) setSummary(data as RmsSummary)
    })
  }, [propertyId])

  const TAB_META: Record<Tab, { label: string; icon: React.ReactNode; count?: number }> = {
    rms: { label: tt('rev.tab.rms', 'Recomendações'), icon: <Sparkles size={13} strokeWidth={1.5} />, count: summary?.pending },
    compset: { label: tt('rev.tab.compset', 'Comp set'), icon: <Building2 size={13} strokeWidth={1.5} /> },
    parity: { label: tt('rev.tab.parity', 'Paridade'), icon: <Scale size={13} strokeWidth={1.5} />, count: summary?.parity_open },
    calendar: { label: tt('rev.tab.calendar', 'Calendário'), icon: <CalendarDays size={13} strokeWidth={1.5} /> },
    settings: { label: tt('rev.tab.settings', 'Ajustes'), icon: <Settings2 size={13} strokeWidth={1.5} /> },
    audit: { label: tt('rev.tab.audit', 'Trilha'), icon: <History size={13} strokeWidth={1.5} /> },
    mcp: { label: tt('rev.tab.mcp', 'Assistentes de IA'), icon: <Bot size={13} strokeWidth={1.5} /> },
  }

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.revenue', 'Central de receita')} />
      <div className="mx-auto max-w-[1440px] px-5 md:px-10 lg:px-16 py-8 md:py-10 space-y-7">
        <Reveal>
          <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="max-w-2xl">
              <p className="kicker mb-3">{tt('rev.kicker', 'Receita · RMS')}</p>
              <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">{tt('rev.title', 'Central de receita')}</h1>
              <p className="mt-2 text-sm text-ink-400">
                {tt('rev.subtitle', 'Preço recomendado por data e tipo de quarto, sempre explicado: ocupação, ritmo, ano anterior, comp set e calendário.')}
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <Link href="/manager/rates" className="cc-btn-ghost !py-2">
                <Tag size={13} strokeWidth={1.5} /> {tt('nav.rates', 'Tarifário')}
              </Link>
              <Link href="/manager/forecast" className="cc-btn-ghost !py-2">
                <LineChart size={13} strokeWidth={1.5} /> {tt('nav.forecast', 'Previsão')}
              </Link>
            </div>
          </header>
        </Reveal>

        {!propertyId && !loading ? (
          <div className="card-luxury">
            <EmptyState title={tt('rev.noProperty', 'Nenhum hotel selecionado.')} meta="propriedade · —" />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <KpiTile
                icon={<Sparkles size={16} strokeWidth={1.5} />}
                label={tt('rev.kpi.pending', 'A decidir')}
                value={summary?.pending ?? null}
                hint={summary ? `${summary.increase} ${tt('rev.kpi.up', 'subir')} · ${summary.decrease} ${tt('rev.kpi.down', 'baixar')}` : undefined}
                tone={(summary?.pending ?? 0) > 0 ? 'attention' : 'neutral'}
              />
              <KpiTile
                icon={<Bot size={16} strokeWidth={1.5} />}
                label={tt('rev.kpi.mode', 'Modo')}
                text={summary ? (summary.mode === 'autopilot' ? tt('rev.set.autopilot', 'Autopilot') : tt('rev.set.manual', 'Manual')) : '—'}
                hint={summary ? `${summary.strategy} · ${summary.last_run_at ? formatDateTime(summary.last_run_at) : tt('rev.kpi.neverRun', 'nunca gerado')}` : undefined}
                tone={summary?.mode === 'autopilot' ? 'good' : 'neutral'}
              />
              <KpiTile
                icon={<History size={16} strokeWidth={1.5} />}
                label={tt('rev.kpi.applied', 'Aplicadas 7d')}
                value={summary?.applied_7d ?? null}
                hint={tt('rev.kpi.appliedHint', 'mudanças de tarifa na trilha')}
              />
              <KpiTile
                icon={<AlertTriangle size={16} strokeWidth={1.5} />}
                label={tt('rev.kpi.alerts', 'Alertas')}
                value={summary?.alerts_open ?? null}
                hint={summary ? `${summary.parity_open} ${tt('rev.kpi.parity', 'de paridade')} · ${summary.competitors} ${tt('rev.kpi.competitors', 'concorrentes')}` : undefined}
                tone={(summary?.alerts_open ?? 0) > 0 ? 'attention' : 'neutral'}
              />
            </div>

            <Reveal delay={0.05}>
              <div role="tablist" aria-label={tt('rev.sections', 'Seções')} className="glass-subtle inline-flex flex-wrap items-center gap-1 rounded-[22px] p-1">
                {TABS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={tab === t}
                    onClick={() => changeTab(t)}
                    className={cn(SEG_BTN, tab === t ? SEG_ON : SEG_OFF)}
                  >
                    {TAB_META[t].icon}
                    {TAB_META[t].label}
                    {!!TAB_META[t].count && <span className="font-mono tabular-nums text-ink-400">{TAB_META[t].count}</span>}
                  </button>
                ))}
              </div>
            </Reveal>

            {propertyId && (
              <div role="tabpanel">
                {tab === 'rms' && <RmsRecommendations propertyId={propertyId} canManage={canManage} onChanged={refreshSummary} />}
                {tab === 'compset' && <CompSetPanel propertyId={propertyId} canManage={canManage} />}
                {tab === 'parity' && <ParityPanel propertyId={propertyId} onChanged={refreshSummary} />}
                {tab === 'calendar' && <CalendarPanel propertyId={propertyId} canManage={canManage} />}
                {tab === 'settings' && <RmsSettingsPanel propertyId={propertyId} canManage={canManage} onChanged={refreshSummary} />}
                {tab === 'audit' && <RmsAuditPanel propertyId={propertyId} canManage={canManage} onChanged={refreshSummary} />}
                {tab === 'mcp' && <McpPanel propertyId={propertyId} canManage={canManage} />}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
