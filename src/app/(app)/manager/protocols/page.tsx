'use client'

/**
 * Protocolos / SOPs — runner de procedimentos operacionais.
 *
 * Reescrita Sprint 24: agora puxa do DB real (tabela `protocols` +
 * `protocol_executions`) via RPC. KPIs, lista priorizada, botão
 * "Iniciar protocolo" → leva ao runner step-by-step.
 *
 * Backend: protocol_dashboard + protocol_list (migration 082).
 * Visual: Design System v3 "Liquid Glass" — KPIs com CountUp, cards em
 * vidro com régua brick nos críticos.
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  BookOpen, AlertTriangle, Clock, ChevronRight,
  Play, Activity, CheckCircle2,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { cn } from '@/lib/utils'

type Dashboard = {
  ok: boolean
  total_protocols: number
  critical_count: number
  in_progress: number
  completed_30d: number
  avg_duration_minutes: number
}

type Protocol = {
  id: string
  title: string
  category: string
  description: string | null
  priority: 'critical' | 'high' | 'standard' | 'low'
  step_count: number
  last_updated: string
  version: number
  in_progress_count: number
  total_executions: number
  last_executed_at: string | null
}

const CHIP = 'inline-flex items-center gap-1 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap'

const PRIORITY_LABEL: Record<Protocol['priority'], { label: string; cls: string }> = {
  critical: { label: 'Crítico',   cls: 'bg-status-alert-soft border-status-alert-border text-status-alert-text' },
  high:     { label: 'Alta',      cls: 'bg-clay-50 border-clay-200 text-clay-600' },
  standard: { label: 'Padrão',    cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  low:      { label: 'Baixa',     cls: 'bg-bone-100 border-bone-200 text-ink-400' },
}

function relative(d: string | null): string {
  if (!d) return 'nunca'
  const min = Math.floor((Date.now() - new Date(d).getTime()) / 60000)
  if (min < 60) return `há ${min}m`
  if (min < 1440) return `há ${Math.floor(min / 60)}h`
  return `há ${Math.floor(min / 1440)}d`
}

export default function ProtocolsPage() {
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [protocols, setProtocols] = useState<Protocol[]>([])

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [dashRes, listRes] = await Promise.all([
        supabase.rpc('protocol_dashboard', { p_property_id: propertyId }),
        supabase.rpc('protocol_list', { p_property_id: propertyId }),
      ])
      if (!dashRes.error) setDashboard(dashRes.data as Dashboard)
      if (!listRes.error) {
        const r = listRes.data as { ok: boolean; protocols: Protocol[] } | null
        setProtocols(r?.protocols ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.protocols', 'Protocolos')} />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <Reveal>
          <p className="kicker mb-2">Operação · Procedimentos</p>
          <h1 className="font-display text-ink-700 text-[30px] md:text-[40px] leading-[1.02] tracking-[-0.025em]">
            Protocolos operacionais
          </h1>
          <p className="text-sm text-ink-400 mt-2.5 max-w-2xl leading-relaxed">
            Procedimentos padronizados com execução passo a passo e auditoria.
            Para momentos críticos, como emergência e overbooking, e rituais, como recepção VIP.
          </p>
        </Reveal>

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile icon={<BookOpen size={14} strokeWidth={1.5} />}
            label="Protocolos" value={dashboard?.total_protocols}
            hint={`${dashboard?.critical_count ?? 0} críticos`} />
          <KpiTile icon={<Activity size={14} strokeWidth={1.5} />}
            label="Em execução"
            value={dashboard?.in_progress}
            tone={dashboard && dashboard.in_progress > 0 ? 'attention' : 'neutral'}
            hint={dashboard && dashboard.in_progress > 0 ? 'agora' : 'nenhum aberto'} />
          <KpiTile icon={<CheckCircle2 size={14} strokeWidth={1.5} />}
            label="Concluídos · 30d" value={dashboard?.completed_30d}
            tone="success" />
          <KpiTile icon={<Clock size={14} strokeWidth={1.5} />}
            label="Duração média" value={dashboard?.avg_duration_minutes} suffix="min"
            hint="por execução" />
        </div>

        {/* Lista */}
        {loading && protocols.length === 0 ? (
          <div className="space-y-3" aria-busy="true">
            {[0, 1, 2].map(i => <div key={i} className="h-[124px] rounded-[20px] bg-bone-100 skeleton-shimmer" />)}
          </div>
        ) : protocols.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<BookOpen size={28} strokeWidth={1.5} />}
              title="Sem protocolos cadastrados."
              description="Protocolos padronizam respostas a emergências e rituais da casa."
            />
          </div>
        ) : (
          <div className="space-y-3">
            {protocols.map(p => <ProtocolCard key={p.id} protocol={p} />)}
          </div>
        )}
      </div>
    </div>
  )
}

function KpiTile({
  icon, label, value, hint, tone, suffix,
}: {
  icon: React.ReactNode
  label: string
  value: number | undefined
  hint?: string
  tone?: 'attention' | 'success' | 'neutral'
  suffix?: string
}) {
  const cls = tone === 'attention' ? 'text-clay-600' :
              tone === 'success' ? 'text-sage-600' :
              'text-ink-400'
  return (
    <div className="card-luxury p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker truncate">{label}</span>
        <span className={cls}>{icon}</span>
      </div>
      <div className="mt-3 flex items-baseline gap-1.5">
        {typeof value === 'number' ? (
          <CountUp value={value} className="font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
        ) : (
          <span className="font-display text-[32px] leading-none text-ink-300">—</span>
        )}
        {suffix && typeof value === 'number' && <span className="text-sm text-ink-400">{suffix}</span>}
      </div>
      {hint && <div className="mono-label !text-[10px] mt-2">{hint}</div>}
    </div>
  )
}

function ProtocolCard({ protocol }: { protocol: Protocol }) {
  const prio = PRIORITY_LABEL[protocol.priority]
  const isCritical = protocol.priority === 'critical'

  return (
    <div className="card-luxury hover-lift p-5 relative overflow-hidden">
      {isCritical && (
        <span aria-hidden className="absolute left-0 top-5 bottom-5 w-[3px] rounded-r-full bg-alert-soft" />
      )}
      <Link href={`/manager/protocols/${protocol.id}`} className="block group">
        <div className="flex items-center gap-2 flex-wrap mb-1.5">
          <h3 className="font-display text-[19px] leading-tight tracking-[-0.01em] text-ink-700 group-hover:text-mh-brand transition-colors duration-mh-fast ease-mh">
            {protocol.title}
          </h3>
          <span className={cn(CHIP, prio.cls)}>
            {isCritical && <AlertTriangle size={10} strokeWidth={1.5} />}
            {prio.label}
          </span>
          {protocol.in_progress_count > 0 && (
            <span className={cn(CHIP, 'bg-status-progress-soft border-status-progress-border text-status-progress-text')}>
              <span className="h-1.5 w-1.5 rounded-full bg-sage-500 animate-pulse-gentle" />
              {protocol.in_progress_count} em execução
            </span>
          )}
        </div>
        {protocol.description && (
          <p className="text-[13px] text-ink-400 line-clamp-2 leading-relaxed">{protocol.description}</p>
        )}
      </Link>

      <div className="flex items-center justify-between gap-3 pt-3.5 mt-3.5 border-t border-bone-200 flex-wrap">
        <div className="flex items-center gap-3 text-[11px] text-ink-400 flex-wrap">
          <span className="inline-flex items-center gap-1">
            <BookOpen size={12} strokeWidth={1.5} />
            <span className="font-mono tabular-nums">{protocol.step_count}</span> passos
          </span>
          <span className="text-ink-200">·</span>
          <span><span className="font-mono tabular-nums">{protocol.total_executions}</span> execuções</span>
          {protocol.last_executed_at && (
            <>
              <span className="text-ink-200">·</span>
              <span className="font-mono">última {relative(protocol.last_executed_at)}</span>
            </>
          )}
        </div>
        <Link href={`/manager/protocols/${protocol.id}`} className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
          <Play size={12} strokeWidth={1.5} />
          Iniciar
          <ChevronRight size={12} strokeWidth={1.5} className="-mr-1 text-ink-300" />
        </Link>
      </div>
    </div>
  )
}
