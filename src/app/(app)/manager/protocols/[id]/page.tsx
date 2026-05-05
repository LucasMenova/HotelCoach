'use client'

/**
 * Detalhe de protocolo — passos + history de execuções + botão "Iniciar".
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, Play, BookOpen, AlertTriangle, Clock,
  CheckCircle2, XCircle, Activity, ChevronRight, User, Tag,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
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

const PRIORITY_LABEL: Record<Protocol['priority'], { label: string; cls: string }> = {
  critical: { label: 'Crítico',  cls: 'bg-clay-100 border-clay-300 text-clay-800' },
  high:     { label: 'Alta',     cls: 'bg-clay-50 border-clay-200 text-clay-700' },
  standard: { label: 'Padrão',   cls: 'bg-bone-100 border-bone-200 text-ink-500' },
  low:      { label: 'Baixa',    cls: 'bg-bone-50 border-bone-200 text-ink-400' },
}

const STATUS_LABEL: Record<Execution['status'], { label: string; cls: string; icon: React.ReactNode }> = {
  in_progress: { label: 'Em andamento', cls: 'bg-sage-50 border-sage-200 text-sage-700',  icon: <Activity size={11} strokeWidth={1.5} /> },
  completed:   { label: 'Concluído',    cls: 'bg-ink-50 border-ink-200 text-ink-600',     icon: <CheckCircle2 size={11} strokeWidth={1.5} /> },
  abandoned:   { label: 'Abandonado',   cls: 'bg-bone-100 border-bone-200 text-ink-500',  icon: <XCircle size={11} strokeWidth={1.5} /> },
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

  if (loading) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('nav.protocols', 'Protocolo')} />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">Carregando…</div>
      </div>
    )
  }

  if (!data?.protocol) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('nav.protocols', 'Protocolo')} />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">
          Protocolo não encontrado.
        </div>
      </div>
    )
  }

  const proto = data.protocol
  const history = data.history ?? []
  const inProgress = history.filter(h => h.status === 'in_progress')
  const prio = PRIORITY_LABEL[proto.priority]

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('nav.protocols', 'Protocolo')} />
      <div className="mx-auto max-w-3xl px-6 md:px-10 py-8 space-y-6">
        <button onClick={() => router.push('/manager/protocols')}
          className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-700">
          <ArrowLeft size={14} strokeWidth={1.5} /> Voltar
        </button>

        {/* Header */}
        <div className="card-luxury p-5">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <h1 className="font-display text-[22px] text-ink-700">{proto.title}</h1>
                <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', prio.cls)}>
                  {proto.priority === 'critical' && <AlertTriangle size={9} strokeWidth={1.5} />}
                  {prio.label}
                </span>
              </div>
              {proto.description && (
                <p className="text-sm text-ink-500">{proto.description}</p>
              )}
              <div className="flex items-center gap-2 mt-2 text-[11px] text-ink-400 flex-wrap">
                <span className="inline-flex items-center gap-1">
                  <Tag size={10} strokeWidth={1.5} />
                  {proto.category}
                </span>
                <span>·</span>
                <span>v{proto.version}</span>
                <span>·</span>
                <span>atualizado em {formatDate(proto.last_updated)}</span>
              </div>
            </div>
            <button onClick={start} disabled={starting}
              className="cc-btn-primary disabled:opacity-50 flex-shrink-0">
              <Play size={14} strokeWidth={1.5} />
              {starting ? 'Iniciando…' : 'Iniciar protocolo'}
            </button>
          </div>
        </div>

        {/* In-progress alerta */}
        {inProgress.length > 0 && (
          <div className="card-luxury p-4 border-l-4 border-l-sage-500">
            <div className="flex items-center gap-2 mb-2 text-sage-700">
              <Activity size={14} strokeWidth={1.5} className="animate-pulse" />
              <span className="text-[11px] uppercase tracking-wider font-medium">
                {inProgress.length} execução em andamento
              </span>
            </div>
            <div className="space-y-2">
              {inProgress.map(e => (
                <Link key={e.id} href={`/manager/protocols/run/${e.id}`}
                  className="flex items-center gap-2 text-sm text-ink-700 hover:underline">
                  {e.started_by_name ?? 'Alguém'}
                  <span className="text-ink-400">·</span>
                  <span className="text-xs text-ink-500">
                    iniciado {formatDate(e.started_at)} · {e.completed_steps_count}/{e.total_steps} steps
                  </span>
                  <ChevronRight size={12} strokeWidth={1.5} className="text-ink-300" />
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Steps preview */}
        <div>
          <h3 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
            <BookOpen size={11} strokeWidth={1.5} />
            Passos · {proto.steps.length}
          </h3>
          <div className="card-luxury overflow-hidden divide-y divide-bone-100">
            {proto.steps.map(s => (
              <div key={s.order} className="p-3 flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-bone-100 text-ink-500 text-xs flex items-center justify-center flex-shrink-0">
                  {s.order}
                </span>
                <span className="text-sm text-ink-700">{s.text}</span>
              </div>
            ))}
          </div>
        </div>

        {/* History */}
        <div>
          <h3 className="text-[11px] uppercase tracking-wider text-ink-500 mb-3 flex items-center gap-2">
            <Clock size={11} strokeWidth={1.5} />
            Histórico de execuções · {history.length}
          </h3>
          {history.length === 0 ? (
            <div className="card-luxury p-6 text-center text-sm text-ink-400">
              Nenhuma execução registrada ainda.
            </div>
          ) : (
            <div className="card-luxury overflow-hidden divide-y divide-bone-100">
              {history.map(e => {
                const st = STATUS_LABEL[e.status]
                return (
                  <Link key={e.id} href={`/manager/protocols/run/${e.id}`}
                    className="p-3 flex items-center gap-3 hover:bg-bone-50 transition-colors">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-0.5">
                        <span className={cn('text-[10px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1', st.cls)}>
                          {st.icon}{st.label}
                        </span>
                        <span className="text-sm text-ink-700">
                          {e.started_by_name ?? 'Alguém'}
                        </span>
                        <span className="text-xs text-ink-400">
                          {e.completed_steps_count}/{e.total_steps} passos
                        </span>
                      </div>
                      <div className="text-[11px] text-ink-500">
                        {formatDate(e.started_at)}
                        {e.duration_seconds !== null && ` · ${durationLabel(e.duration_seconds)}`}
                        {e.abandon_reason && ` · motivo: ${e.abandon_reason}`}
                      </div>
                      {e.notes && (
                        <p className="text-[11px] text-ink-500 mt-1 italic line-clamp-1">"{e.notes}"</p>
                      )}
                    </div>
                    <ChevronRight size={14} strokeWidth={1.5} className="text-ink-300" />
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
