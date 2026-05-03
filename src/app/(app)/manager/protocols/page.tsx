'use client'

/**
 * Protocolos / SOPs — runner de procedimentos operacionais.
 *
 * Reescrita Sprint 24: agora puxa do DB real (tabela `protocols` +
 * `protocol_executions`) via RPC. KPIs, lista priorizada, botão
 * "Iniciar protocolo" → leva ao runner step-by-step.
 *
 * Backend: protocol_dashboard + protocol_list (migration 082).
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  BookOpen, Shield, AlertTriangle, Clock, ChevronRight,
  Play, Activity, CheckCircle2, Sparkles, Users,
} from 'lucide-react'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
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

const PRIORITY_LABEL: Record<Protocol['priority'], { label: string; cls: string }> = {
  critical: { label: 'Crítico',   cls: 'bg-clay-100 border-clay-300 text-clay-800' },
  high:     { label: 'Alta',      cls: 'bg-clay-50 border-clay-200 text-clay-700' },
  standard: { label: 'Padrão',    cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  low:      { label: 'Baixa',     cls: 'bg-bone-50 border-bone-200 text-ink-400' },
}

function relative(d: string | null): string {
  if (!d) return 'nunca'
  const min = Math.floor((Date.now() - new Date(d).getTime()) / 60000)
  if (min < 60) return `há ${min}m`
  if (min < 1440) return `há ${Math.floor(min / 60)}h`
  return `há ${Math.floor(min / 1440)}d`
}

export default function ProtocolsPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [protocols, setProtocols] = useState<Protocol[]>([])

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const [dashRes, listRes] = await Promise.all([
      supabase.rpc('protocol_dashboard', { p_property_id: propertyId }),
      supabase.rpc('protocol_list', { p_property_id: propertyId }),
    ])
    if (!dashRes.error) setDashboard(dashRes.data as Dashboard)
    if (!listRes.error) {
      const r = listRes.data as { ok: boolean; protocols: Protocol[] } | null
      setProtocols(r?.protocols ?? [])
    }
    setLoading(false)
  }, [propertyId, authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Protocolos" />
      <div className="mx-auto max-w-[1440px] px-6 md:px-10 lg:px-16 py-8 md:py-10 space-y-6">
        <div>
          <h1 className="font-display text-ink-700 leading-[1.05] tracking-[-0.015em] text-[22px] md:text-cc-display-sm lg:text-cc-display-md mb-1">
            Protocolos operacionais
          </h1>
          <p className="text-sm text-ink-400">
            Procedimentos padronizados (SOPs) com execução passo-a-passo e auditoria.
            Use em momentos críticos (emergência, overbooking) ou rituais (VIP).
          </p>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <KpiTile icon={<BookOpen size={16} strokeWidth={1.5} />}
            label="Protocolos" value={dashboard?.total_protocols ?? '—'}
            hint={`${dashboard?.critical_count ?? 0} críticos`} />
          <KpiTile icon={<Activity size={16} strokeWidth={1.5} />}
            label="Em execução"
            value={dashboard?.in_progress ?? '—'}
            tone={dashboard && dashboard.in_progress > 0 ? 'attention' : 'neutral'}
            hint={dashboard && dashboard.in_progress > 0 ? 'agora mesmo' : 'nenhum aberto'} />
          <KpiTile icon={<CheckCircle2 size={16} strokeWidth={1.5} />}
            label="Concluídos 30d" value={dashboard?.completed_30d ?? '—'}
            tone="success" />
          <KpiTile icon={<Clock size={16} strokeWidth={1.5} />}
            label="Duração média" value={dashboard ? `${dashboard.avg_duration_minutes} min` : '—'}
            hint="por execução" />
        </div>

        {/* Lista */}
        {loading ? (
          <div className="py-10 text-center text-sm text-ink-400">Carregando…</div>
        ) : protocols.length === 0 ? (
          <div className="card-luxury p-10 text-center">
            <BookOpen size={24} strokeWidth={1.5} className="text-ink-300 mx-auto mb-3" />
            <p className="text-sm text-ink-500">Sem protocolos cadastrados.</p>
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
  icon, label, value, hint, tone,
}: {
  icon: React.ReactNode
  label: string
  value: number | string
  hint?: string
  tone?: 'attention' | 'success' | 'neutral'
}) {
  const cls = tone === 'attention' ? 'text-clay-500' :
              tone === 'success' ? 'text-sage-600' :
              'text-ink-400'
  return (
    <div className="card-luxury p-4">
      <div className={cn('flex items-center gap-1.5 text-[11px] uppercase tracking-wider', cls)}>
        {icon}<span>{label}</span>
      </div>
      <div className="font-display text-3xl text-ink-700 mt-1">{value}</div>
      {hint && <div className="text-[10px] text-ink-400 mt-0.5">{hint}</div>}
    </div>
  )
}

function ProtocolCard({ protocol }: { protocol: Protocol }) {
  const prio = PRIORITY_LABEL[protocol.priority]
  const isCritical = protocol.priority === 'critical'

  return (
    <div className={cn(
      'card-luxury p-4 transition-colors',
      isCritical && 'border-l-4 border-l-clay-500'
    )}>
      <div className="flex items-start justify-between gap-3 mb-2">
        <Link href={`/manager/protocols/${protocol.id}`}
          className="flex-1 min-w-0 group">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <h3 className="font-medium text-ink-700 group-hover:text-sage-600 truncate">{protocol.title}</h3>
            <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', prio.cls)}>
              {isCritical && <AlertTriangle size={9} strokeWidth={1.5} />}
              {prio.label}
            </span>
            {protocol.in_progress_count > 0 && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-sage-50 border border-sage-200 text-sage-700 inline-flex items-center gap-1 animate-pulse">
                <Activity size={9} strokeWidth={1.5} />
                {protocol.in_progress_count} em execução
              </span>
            )}
          </div>
          {protocol.description && (
            <p className="text-xs text-ink-500 line-clamp-2">{protocol.description}</p>
          )}
        </Link>
      </div>

      <div className="flex items-center justify-between pt-3 border-t border-bone-100">
        <div className="flex items-center gap-3 text-[11px] text-ink-500 flex-wrap">
          <span className="inline-flex items-center gap-1">
            <BookOpen size={11} strokeWidth={1.5} />
            {protocol.step_count} passos
          </span>
          <span>·</span>
          <span>{protocol.total_executions} execuções</span>
          {protocol.last_executed_at && (
            <>
              <span>·</span>
              <span>última {relative(protocol.last_executed_at)}</span>
            </>
          )}
        </div>
        <Link href={`/manager/protocols/${protocol.id}`}
          className="cc-btn-primary !px-3 !py-1.5 !text-xs inline-flex items-center gap-1">
          <Play size={11} strokeWidth={1.5} />
          Iniciar
        </Link>
      </div>
    </div>
  )
}
