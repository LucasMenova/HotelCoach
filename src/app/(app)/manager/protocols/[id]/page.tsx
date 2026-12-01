'use client'

/**
 * Detalhe de protocolo — passos + history de execuções + botão "Iniciar".
 * Visual: Design System v3 "Liquid Glass".
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, Play, BookOpen, AlertTriangle, Clock,
  CheckCircle2, XCircle, Activity, ChevronRight, User, Tag, Loader2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { EmptyState } from '@/components/shared/EmptyState'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Step = { order: number; text: string }

type Protocol = {
  id: string
  title: string
  category: string
  description: string | null
  priority: 'critical' | 'high' | 'standard' | 'low'
  steps: Step[]
  tags: string[] | null
  version: number
  last_updated: string
}

type Execution = {
  id: string
  status: 'in_progress' | 'completed' | 'abandoned'
  started_at: string
  completed_at: string | null
  abandoned_at: string | null
  abandon_reason: string | null
  duration_seconds: number | null
  started_by: string | null
  started_by_name: string | null
  completed_steps_count: number
  total_steps: number
  context: Record<string, unknown>
  notes: string | null
}

type Detail = {
  ok: boolean
  protocol?: Protocol
  history?: Execution[]
  error?: string
}

const CHIP = 'inline-flex items-center gap-1 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap'

const PRIORITY_LABEL: Record<Protocol['priority'], { label: string; cls: string }> = {
  critical: { label: 'Crítico',  cls: 'bg-status-alert-soft border-status-alert-border text-status-alert-text' },
  high:     { label: 'Alta',     cls: 'bg-clay-50 border-clay-200 text-clay-600' },
  standard: { label: 'Padrão',   cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  low:      { label: 'Baixa',    cls: 'bg-bone-100 border-bone-200 text-ink-400' },
}

const STATUS_LABEL: Record<Execution['status'], { label: string; cls: string; icon: React.ReactNode }> = {
  in_progress: { label: 'Em andamento', cls: 'bg-status-progress-soft border-status-progress-border text-status-progress-text', icon: <Activity size={11} strokeWidth={1.5} /> },
  completed:   { label: 'Concluído',    cls: 'bg-status-ready-soft border-status-ready-border text-status-ready-text',           icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  abandoned:   { label: 'Abandonado',   cls: 'bg-bone-100 border-bone-200 text-ink-500',                                          icon: <XCircle size={11} strokeWidth={1.5} /> },
}

function formatDate(d: string | null): string {
  if (!d) return '—'
  const dt = new Date(d)
  return `${dt.toLocaleDateString(getBcpLocaleNow())} ${dt.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })}`
}

function durationLabel(seconds: number | null): string {
  if (seconds === null) return '—'
  const min = Math.floor(seconds / 60)
  const s = seconds % 60
  if (min === 0) return `${s}s`
  return `${min}min ${s}s`
}

export default function ProtocolDetailPage() {
  const params = useParams()
  const router = useRouter()
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id
  const protocolId = String(params?.id ?? '')

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Detail | null>(null)
  const [starting, setStarting] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId || !protocolId) return
    setLoading(true)
    const { data: r, error } = await supabase.rpc('protocol_detail', { p_protocol_id: protocolId })
    setLoading(false)
    if (error) { toast.error(error.message); return }
    const result = r as Detail | null
    if (!result?.ok) { toast.error(result?.error ?? 'Erro'); return }
    setData(result)
  }, [propertyId, protocolId])

  usePageBootstrap(load, setLoading)

  const start = async () => {
    if (!propertyId) return
    setStarting(true)
    const { data: r, error } = await supabase.rpc('protocol_start', {
      p_protocol_id: protocolId, p_context: {},
    })
    setStarting(false)
    if (error) { toast.error(error.message); return }
    const result = r as { ok: boolean; execution_id?: string; error?: string } | null
    if (!result?.ok) { toast.error(result?.error ?? 'Erro'); return }
    toast.success('Protocolo iniciado')
    router.push(`/manager/protocols/run/${result.execution_id}`)
  }


  if (loading && !data) {
    return (
      <div className="page-enter min-h-screen">
        <Header title={tt('nav.protocols', 'Protocolo')} />
        <div className="mx-auto max-w-3xl px-6 md:px-10 py-8 space-y-4" aria-busy="true">
          <div className="h-5 w-20 rounded-full bg-bone-100 skeleton-shimmer" />
          <div className="card-luxury p-6 space-y-3">
            <div className="h-8 w-2/3 rounded-full bg-bone-100 skeleton-shimmer" />
            <div className="h-3 w-1/2 rounded-full bg-bone-100 skeleton-shimmer" />
          </div>
          <div className="card-luxury p-4 space-y-2">
            {[0, 1, 2, 3].map(i => <div key={i} className="h-11 rounded-[14px] bg-bone-100 skeleton-shimmer" />)}
          </div>
        </div>
      </div>
    )
  }

  if (!data?.protocol) {
    return (
      <div className="page-enter min-h-screen">
        <Header title={tt('nav.protocols', 'Protocolo')} />
        <div className="mx-auto max-w-3xl px-6 md:px-10 py-10">
          <div className="card-luxury">
            <EmptyState
              icon={<BookOpen size={28} strokeWidth={1.5} />}
              title="Protocolo não encontrado."
              meta={`id · ${protocolId}`}
              action={
                <button onClick={() => router.push('/manager/protocols')} className="cc-btn-secondary">
                  <ArrowLeft size={14} strokeWidth={1.5} />
                  Voltar aos protocolos
                </button>
              }
            />
          </div>
        </div>
      </div>
    )
  }

  const proto = data.protocol
  const history = data.history ?? []
  const inProgress = history.filter(h => h.status === 'in_progress')
  const prio = PRIORITY_LABEL[proto.priority]

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('nav.protocols', 'Protocolo')} />
      <div className="mx-auto max-w-3xl px-6 md:px-10 py-8 space-y-6">
        <button onClick={() => router.push('/manager/protocols')}
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-2">
          <ArrowLeft size={14} strokeWidth={1.5} /> Voltar
        </button>

        {/* Header */}
        <div className="card-luxury liquid-edge p-6 relative overflow-hidden">
          {proto.priority === 'critical' && (
            <span aria-hidden className="absolute left-0 top-6 bottom-6 w-[3px] rounded-r-full bg-alert-soft" />
          )}
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="flex-1 min-w-[240px]">
              <p className="kicker mb-2 inline-flex items-center gap-1.5">
                <Tag size={11} strokeWidth={1.5} />
                {proto.category} · v{proto.version}
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="font-display text-[28px] md:text-[32px] leading-[1.05] tracking-[-0.02em] text-ink-700">{proto.title}</h1>
                <span className={cn(CHIP, prio.cls)}>
                  {proto.priority === 'critical' && <AlertTriangle size={10} strokeWidth={1.5} />}
                  {prio.label}
                </span>
              </div>
              {proto.description && (
                <p className="text-[15px] text-ink-500 mt-2.5 leading-relaxed">{proto.description}</p>
              )}
              <p className="mono-label !text-[10px] mt-3">
                atualizado em {formatDate(proto.last_updated)}
              </p>
            </div>
            <button onClick={start} disabled={starting} className="cc-btn-primary flex-shrink-0">
              {starting
                ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                : <Play size={14} strokeWidth={1.5} />}
              {starting ? 'Iniciando…' : 'Iniciar protocolo'}
            </button>
          </div>
        </div>

        {/* Execuções em andamento */}
        {inProgress.length > 0 && (
          <div className="cc-card-agora p-5">
            <p className="kicker mb-3 inline-flex items-center gap-2 !text-mh-brand">
              <span className="h-1.5 w-1.5 rounded-full bg-sage-500 animate-pulse-gentle" />
              {inProgress.length} {inProgress.length === 1 ? 'execução em andamento' : 'execuções em andamento'}
            </p>
            <div className="space-y-1">
              {inProgress.map(e => (
                <Link key={e.id} href={`/manager/protocols/run/${e.id}`}
                  className="group flex items-center gap-2 text-sm text-ink-700 rounded-full -mx-2 px-2 py-1.5 transition-colors duration-mh-fast ease-mh hover:bg-sage-500/[0.08]">
                  <User size={13} strokeWidth={1.5} className="text-sage-600" />
                  {e.started_by_name ?? 'Alguém'}
                  <span className="mono-label !text-[10px] tabular-nums">
                    {formatDate(e.started_at)} · {e.completed_steps_count}/{e.total_steps} passos
                  </span>
                  <ChevronRight size={14} strokeWidth={1.5} className="ml-auto text-ink-300 group-hover:translate-x-0.5 transition-transform duration-mh-base ease-mh" />
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Passos */}
        <section>
          <p className="kicker mb-3 inline-flex items-center gap-2">
            <BookOpen size={12} strokeWidth={1.5} />
            Passos · {proto.steps.length}
          </p>
          <ol className="card-luxury overflow-hidden divide-y divide-bone-100 stagger-in">
            {proto.steps.map(s => (
              <li key={s.order} className="px-5 py-3.5 flex items-start gap-4">
                <span className="num text-[22px] leading-none text-ink-300 w-7 flex-shrink-0 text-right tabular-nums">
                  {String(s.order).padStart(2, '0')}
                </span>
                <span className="text-sm text-ink-700 leading-relaxed pt-0.5">{s.text}</span>
              </li>
            ))}
          </ol>
        </section>

        {/* Histórico */}
        <section>
          <p className="kicker mb-3 inline-flex items-center gap-2">
            <Clock size={12} strokeWidth={1.5} />
            Histórico de execuções · {history.length}
          </p>
          {history.length === 0 ? (
            <div className="card-luxury">
              <EmptyState title="Nenhuma execução ainda." className="!py-10" />
            </div>
          ) : (
            <div className="card-luxury overflow-hidden divide-y divide-bone-100">
              {history.map(e => {
                const st = STATUS_LABEL[e.status]
                return (
                  <Link key={e.id} href={`/manager/protocols/run/${e.id}`}
                    className="group px-5 py-3.5 flex items-center gap-3 transition-colors duration-mh-fast ease-mh hover:bg-sage-500/[0.06]">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className={cn(CHIP, st.cls)}>
                          {st.icon}{st.label}
                        </span>
                        <span className="text-sm text-ink-700">
                          {e.started_by_name ?? 'Alguém'}
                        </span>
                        <span className="font-mono text-[11px] text-ink-400 tabular-nums">
                          {e.completed_steps_count}/{e.total_steps} passos
                        </span>
                      </div>
                      <div className="mono-label !text-[10px] tabular-nums">
                        {formatDate(e.started_at)}
                        {e.duration_seconds !== null && ` · ${durationLabel(e.duration_seconds)}`}
                      </div>
                      {e.abandon_reason && (
                        <p className="text-[12px] text-ink-400 mt-1">Motivo: {e.abandon_reason}</p>
                      )}
                      {e.notes && (
                        <p className="text-[12px] text-ink-500 mt-1 line-clamp-1">“{e.notes}”</p>
                      )}
                    </div>
                    <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300 group-hover:text-mh-ink-secondary group-hover:translate-x-0.5 transition-transform duration-mh-base ease-mh" />
                  </Link>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
