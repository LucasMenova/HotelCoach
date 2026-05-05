'use client'

/**
 * Runner de protocolo — execução step-by-step com timestamp por passo.
 *
 * Backend: protocol_execution_get + protocol_complete_step + protocol_finish
 * + protocol_abandon (migration 082).
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, CheckCircle2, Circle, Clock, Activity, AlertTriangle,
  XCircle, ChevronRight, Save, X, MessageSquare, User,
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
type CompletedStep = {
  order: number
  completed_at: string
  completed_by: string | null
  notes?: string | null
}

type Execution = {
  id: string
  protocol_id: string
  protocol_title: string
  protocol_category: string
  protocol_priority: 'critical' | 'high' | 'standard' | 'low'
  status: 'in_progress' | 'completed' | 'abandoned'
  started_at: string
  completed_at: string | null
  abandoned_at: string | null
  abandon_reason: string | null
  duration_seconds: number | null
  started_by: string | null
  started_by_name: string | null
  steps: Step[]
  completed_steps: CompletedStep[]
  context: Record<string, unknown>
  notes: string | null
}

function formatDateTime(d: string | null): string {
  if (!d) return '—'
  const dt = new Date(d)
  return `${dt.toLocaleDateString(getBcpLocaleNow())} ${dt.toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
}

function durationLive(startedAt: string, completedAt: string | null): string {
  const end = completedAt ? new Date(completedAt) : new Date()
  const seconds = Math.floor((end.getTime() - new Date(startedAt).getTime()) / 1000)
  const min = Math.floor(seconds / 60)
  const s = seconds % 60
  if (min === 0) return `${s}s`
  if (min < 60) return `${min}m ${s}s`
  return `${Math.floor(min / 60)}h ${min % 60}m`
}

export default function ProtocolRunnerPage() {
  const params = useParams()
  const router = useRouter()
  const { t, tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id
  const executionId = String(params?.id ?? '')

  const [loading, setLoading] = useState(true)
  const [exec, setExec] = useState<Execution | null>(null)
  const [stepNotes, setStepNotes] = useState<Record<number, string>>({})
  const [editingNoteFor, setEditingNoteFor] = useState<number | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [finishNotes, setFinishNotes] = useState('')
  const [showFinishModal, setShowFinishModal] = useState(false)
  const [showAbandonModal, setShowAbandonModal] = useState(false)
  const [abandonReason, setAbandonReason] = useState('')
  const [tick, setTick] = useState(0)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId || !executionId) return
    setLoading(true)
    const { data: r, error } = await supabase.rpc('protocol_execution_get', { p_execution_id: executionId })
    setLoading(false)
    if (error) { toast.error(error.message); return }
    const result = r as { ok: boolean; execution?: Execution; error?: string } | null
    if (!result?.ok || !result.execution) { toast.error(result?.error ?? 'Erro'); return }
    setExec(result.execution)
  }, [propertyId, executionId])

  usePageBootstrap(load, setLoading)

  // Tick a cada segundo pra atualizar duração ao vivo
  useEffect(() => {
    if (exec?.status !== 'in_progress') return
    const id = setInterval(() => setTick(t => t + 1), 1000)
    return () => clearInterval(id)
  }, [exec?.status])

  const completeStep = async (order: number, notes?: string) => {
    setBusy(order)
    const { data, error } = await supabase.rpc('protocol_complete_step', {
      p_execution_id: executionId,
      p_step_order: order,
      p_notes: notes ?? null,
    })
    setBusy(null)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; completed_count?: number; total?: number; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    setEditingNoteFor(null)
    if (r.completed_count === r.total) {
      toast.success('Todos os passos concluídos!')
    }
    load()
  }

  const finish = async () => {
    setBusy(-1)
    const { data, error } = await supabase.rpc('protocol_finish', {
      p_execution_id: executionId,
      p_notes: finishNotes.trim() || null,
    })
    setBusy(null)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    toast.success('Protocolo concluído')
    setShowFinishModal(false)
    load()
  }

  const abandon = async () => {
    if (abandonReason.trim().length < 3) {
      toast.error('Motivo obrigatório (3+ caracteres)')
      return
    }
    setBusy(-1)
    const { data, error } = await supabase.rpc('protocol_abandon', {
      p_execution_id: executionId,
      p_reason: abandonReason.trim(),
    })
    setBusy(null)
    if (error) { toast.error(error.message); return }
    const r = data as { ok: boolean; error?: string } | null
    if (!r?.ok) { toast.error(r?.error ?? 'Erro'); return }
    toast.success('Protocolo abandonado')
    setShowAbandonModal(false)
    load()
  }

  if (loading) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('protocols.run', 'Execução')} />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">Carregando…</div>
      </div>
    )
  }

  if (!exec) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header title={tt('protocols.run', 'Execução')} />
        <div className="mx-auto max-w-3xl px-6 py-10 text-center text-sm text-ink-400">
          Execução não encontrada.
        </div>
      </div>
    )
  }

  const completedMap = new Map(exec.completed_steps.map(s => [s.order, s]))
  const completedCount = exec.completed_steps.length
  const totalSteps = exec.steps.length
  const progress = totalSteps > 0 ? (completedCount / totalSteps) * 100 : 0
  const isRunning = exec.status === 'in_progress'

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title={tt('protocols.run', 'Execução')} />
      <div className="mx-auto max-w-3xl px-6 md:px-10 py-8 space-y-6">
        <button onClick={() => router.push(`/manager/protocols/${exec.protocol_id}`)}
          className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-700">
          <ArrowLeft size={14} strokeWidth={1.5} /> Voltar
        </button>

        {/* Header */}
        <div className={cn(
          'card-luxury p-5',
          exec.protocol_priority === 'critical' && 'border-l-4 border-l-clay-500',
          isRunning && 'border-r-4 border-r-sage-500'
        )}>
          <div className="flex items-center gap-2 mb-2">
            {isRunning && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sage-50 border border-sage-200 text-sage-700 text-[10px]">
                <Activity size={9} strokeWidth={1.5} className="animate-pulse" />
                Em andamento
              </span>
            )}
            {exec.status === 'completed' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-ink-50 border border-ink-200 text-ink-600 text-[10px]">
                <CheckCircle2 size={9} strokeWidth={1.5} />
                Concluído
              </span>
            )}
            {exec.status === 'abandoned' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-bone-100 border border-bone-200 text-ink-500 text-[10px]">
                <XCircle size={9} strokeWidth={1.5} />
                Abandonado
              </span>
            )}
            {exec.protocol_priority === 'critical' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-clay-100 border border-clay-300 text-clay-800 text-[10px]">
                <AlertTriangle size={9} strokeWidth={1.5} />
                Crítico
              </span>
            )}
          </div>
          <h1 className="font-display text-[22px] text-ink-700 mb-2">{exec.protocol_title}</h1>
          <div className="flex items-center gap-3 text-xs text-ink-500 flex-wrap">
            <span className="inline-flex items-center gap-1">
              <User size={11} strokeWidth={1.5} />
              {exec.started_by_name ?? '—'}
            </span>
            <span>·</span>
            <span>iniciado {formatDateTime(exec.started_at)}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <Clock size={11} strokeWidth={1.5} />
              {durationLive(exec.started_at, exec.completed_at ?? exec.abandoned_at)}
              <span className="hidden">{tick}</span>
            </span>
          </div>

          {/* Progress bar */}
          <div className="mt-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] uppercase tracking-wider text-ink-400">Progresso</span>
              <span className="text-xs text-ink-700 font-medium">
                {completedCount} / {totalSteps} passos
              </span>
            </div>
            <div className="h-1.5 bg-bone-100 rounded-full overflow-hidden">
              <div className={cn(
                'h-full rounded-full transition-all',
                progress === 100 ? 'bg-sage-500' : 'bg-ink-700'
              )} style={{ width: `${progress}%` }} />
            </div>
          </div>

          {/* Context info */}
          {Object.keys(exec.context).length > 0 && (
            <div className="mt-3 pt-3 border-t border-bone-100 flex items-center gap-3 text-[11px] text-ink-500 flex-wrap">
              {Object.entries(exec.context).map(([k, v]) => (
                <span key={k} className="inline-flex items-center gap-1">
                  <span className="text-ink-400">{k}:</span>
                  <span className="text-ink-700">{String(v)}</span>
                </span>
              ))}
            </div>
          )}

          {exec.abandon_reason && (
            <div className="mt-3 p-2 rounded-lg bg-clay-50 border border-clay-200 text-xs text-clay-700">
              <strong>Motivo do abandono:</strong> {exec.abandon_reason}
            </div>
          )}

          {exec.notes && (
            <div className="mt-3 pt-3 border-t border-bone-100">
              <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-1">Notas finais</div>
              <p className="text-sm text-ink-700 italic">{exec.notes}</p>
            </div>
          )}
        </div>

        {/* Steps */}
        <div className="space-y-2">
          {exec.steps.sort((a, b) => a.order - b.order).map(step => {
            const completed = completedMap.get(step.order)
            const isCompleted = !!completed
            const isEditing = editingNoteFor === step.order

            return (
              <div key={step.order}
                className={cn(
                  'card-luxury p-4 transition-colors',
                  isCompleted && 'bg-sage-50/30'
                )}>
                <div className="flex items-start gap-3">
                  <button
                    onClick={() => isRunning && !isCompleted && completeStep(step.order)}
                    disabled={!isRunning || busy === step.order}
                    className="mt-0.5 flex-shrink-0">
                    {isCompleted ? (
                      <CheckCircle2 size={20} strokeWidth={1.5} className="text-sage-600" />
                    ) : (
                      <Circle size={20} strokeWidth={1.5} className={cn(
                        'transition-colors',
                        isRunning ? 'text-ink-300 hover:text-ink-500 cursor-pointer' : 'text-bone-300'
                      )} />
                    )}
                  </button>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-[11px] font-mono text-ink-400">#{step.order}</span>
                      {isCompleted && (
                        <span className="text-[10px] text-sage-600">
                          ✓ {formatDateTime(completed.completed_at)}
                        </span>
                      )}
                    </div>
                    <p className={cn(
                      'text-sm',
                      isCompleted ? 'text-ink-500' : 'text-ink-700'
                    )}>
                      {step.text}
                    </p>
                    {completed?.notes && !isEditing && (
                      <p className="text-[11px] text-ink-500 italic mt-2 px-2 py-1 bg-bone-50 rounded">
                        💬 {completed.notes}
                      </p>
                    )}

                    {/* Add note */}
                    {isRunning && (
                      <div className="mt-2">
                        {isEditing ? (
                          <div className="space-y-2">
                            <textarea
                              className="input min-h-[60px]"
                              placeholder="Anotação sobre este passo (opcional)"
                              value={stepNotes[step.order] ?? ''}
                              onChange={e => setStepNotes(s => ({ ...s, [step.order]: e.target.value }))}
                              autoFocus />
                            <div className="flex items-center justify-end gap-2">
                              <button onClick={() => setEditingNoteFor(null)}
                                className="text-xs text-ink-500 hover:underline">Cancelar</button>
                              <button onClick={() => completeStep(step.order, stepNotes[step.order])}
                                disabled={busy === step.order}
                                className="text-xs px-2 py-1 bg-ink-700 text-bone-50 rounded inline-flex items-center gap-1 disabled:opacity-50">
                                <Save size={11} strokeWidth={1.5} />
                                {isCompleted ? 'Atualizar nota' : 'Concluir com nota'}
                              </button>
                            </div>
                          </div>
                        ) : !isCompleted ? (
                          <button onClick={() => setEditingNoteFor(step.order)}
                            className="text-[11px] text-ink-400 hover:text-ink-700 inline-flex items-center gap-1">
                            <MessageSquare size={10} strokeWidth={1.5} />
                            adicionar anotação
                          </button>
                        ) : (
                          <button onClick={() => {
                            setStepNotes(s => ({ ...s, [step.order]: completed?.notes ?? '' }))
                            setEditingNoteFor(step.order)
                          }}
                            className="text-[11px] text-ink-400 hover:text-ink-700 inline-flex items-center gap-1">
                            <MessageSquare size={10} strokeWidth={1.5} />
                            {completed?.notes ? 'editar nota' : 'adicionar nota'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Action buttons (só em in_progress) */}
        {isRunning && (
          <div className="card-luxury p-4 flex items-center justify-between flex-wrap gap-3">
            <button onClick={() => setShowAbandonModal(true)}
              className="text-xs px-3 py-1.5 border border-clay-300 rounded-full text-clay-700 hover:bg-clay-50 inline-flex items-center gap-1">
              <XCircle size={11} strokeWidth={1.5} />
              Abandonar
            </button>
            <div className="flex items-center gap-2">
              <span className="text-xs text-ink-500">
                {completedCount === totalSteps ? 'Todos os passos concluídos!' : `${totalSteps - completedCount} restantes`}
              </span>
              <button onClick={() => setShowFinishModal(true)}
                disabled={completedCount === 0}
                className="cc-btn-primary !text-xs disabled:opacity-50">
                <CheckCircle2 size={13} strokeWidth={1.5} />
                Concluir protocolo
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Finish modal */}
      {showFinishModal && (
        <div className="fixed inset-0 z-50 bg-ink-700/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowFinishModal(false)}>
          <div className="card-luxury max-w-md w-full p-5" onClick={e => e.stopPropagation()}>
            <h3 className="font-display text-base text-ink-700 mb-3">Concluir protocolo</h3>
            <p className="text-sm text-ink-500 mb-3">
              {completedCount} de {totalSteps} passos concluídos.
            </p>
            <textarea className="input min-h-[80px]" placeholder="Notas finais (opcional)"
              value={finishNotes} onChange={e => setFinishNotes(e.target.value)} />
            <div className="flex items-center justify-end gap-2 mt-3">
              <button onClick={() => setShowFinishModal(false)}
                className="text-xs text-ink-500 hover:underline">Cancelar</button>
              <button onClick={finish} disabled={busy === -1}
                className="cc-btn-primary !text-xs disabled:opacity-50">
                <CheckCircle2 size={13} strokeWidth={1.5} />
                Confirmar conclusão
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Abandon modal */}
      {showAbandonModal && (
        <div className="fixed inset-0 z-50 bg-ink-700/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowAbandonModal(false)}>
          <div className="card-luxury max-w-md w-full p-5" onClick={e => e.stopPropagation()}>
            <h3 className="font-display text-base text-ink-700 mb-3">Abandonar protocolo</h3>
            <p className="text-sm text-ink-500 mb-3">
              Por que está abandonando? O motivo fica no histórico para auditoria.
            </p>
            <textarea className="input min-h-[80px]" placeholder="Ex: Cancelamento liberou quarto, não precisa walk-the-guest."
              value={abandonReason} onChange={e => setAbandonReason(e.target.value)} autoFocus />
            <div className="flex items-center justify-end gap-2 mt-3">
              <button onClick={() => setShowAbandonModal(false)}
                className="text-xs text-ink-500 hover:underline">Cancelar</button>
              <button onClick={abandon} disabled={busy === -1 || abandonReason.trim().length < 3}
                className="text-xs px-3 py-1.5 bg-clay-500 text-bone-50 rounded-full inline-flex items-center gap-1 disabled:opacity-50">
                <XCircle size={11} strokeWidth={1.5} />
                Confirmar abandono
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
