'use client'

/**
 * Runner de protocolo — execução step-by-step com timestamp por passo.
 *
 * Backend: protocol_execution_get + protocol_complete_step + protocol_finish
 * + protocol_abandon (migration 082).
 *
 * Visual (Design System v3): progresso animado ember → verdigris, check
 * desenhado por passo, modais com scrim petróleo + painel glass-strong.
 * O skeleton só aparece na primeira carga — recarregar após concluir um
 * passo mantém a tela montada pra que o check e a barra animem.
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  ArrowLeft, CheckCircle2, Clock, AlertTriangle,
  XCircle, Save, X, MessageSquare, User, Check, Loader2, BookOpen,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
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

const CHIP = 'inline-flex items-center gap-1 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap'
const EASE = [0.2, 0.8, 0.2, 1] as const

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
      toast.success('Todos os passos concluídos.')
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


  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion

  if (loading && !exec) {
    return (
      <div className="page-enter min-h-screen">
        <Header title={tt('protocols.run', 'Execução')} />
        <div className="mx-auto max-w-3xl px-6 md:px-10 py-8 space-y-4" aria-busy="true">
          <div className="h-5 w-20 rounded-full bg-bone-100 skeleton-shimmer" />
          <div className="card-luxury p-6 space-y-3">
            <div className="h-4 w-32 rounded-full bg-bone-100 skeleton-shimmer" />
            <div className="h-8 w-2/3 rounded-full bg-bone-100 skeleton-shimmer" />
            <div className="h-2 w-full rounded-full bg-bone-100 skeleton-shimmer" />
          </div>
          {[0, 1, 2].map(i => <div key={i} className="h-20 rounded-[20px] bg-bone-100 skeleton-shimmer" />)}
        </div>
      </div>
    )
  }

  if (!exec) {
    return (
      <div className="page-enter min-h-screen">
        <Header title={tt('protocols.run', 'Execução')} />
        <div className="mx-auto max-w-3xl px-6 md:px-10 py-10">
          <div className="card-luxury">
            <EmptyState
              icon={<BookOpen size={28} strokeWidth={1.5} />}
              title="Execução não encontrada."
              meta={`id · ${executionId}`}
              action={
                <Link href="/manager/protocols" className="cc-btn-secondary">
                  <ArrowLeft size={14} strokeWidth={1.5} />
                  Voltar aos protocolos
                </Link>
              }
            />
          </div>
        </div>
      </div>
    )
  }

  const completedMap = new Map(exec.completed_steps.map(s => [s.order, s]))
  const completedCount = exec.completed_steps.length
  const totalSteps = exec.steps.length
  const progress = totalSteps > 0 ? (completedCount / totalSteps) * 100 : 0
  const isRunning = exec.status === 'in_progress'
  const isCritical = exec.protocol_priority === 'critical'

  return (
    <div className="page-enter min-h-screen">
      <Header title={tt('protocols.run', 'Execução')} />
      <div className="mx-auto max-w-3xl px-6 md:px-10 py-8 space-y-5">
        <button onClick={() => router.push(`/manager/protocols/${exec.protocol_id}`)}
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-2">
          <ArrowLeft size={14} strokeWidth={1.5} /> Voltar
        </button>

        {/* Header */}
        <div className="card-luxury liquid-edge p-6 relative overflow-hidden">
          {isCritical && (
            <span aria-hidden className="absolute left-0 top-6 bottom-6 w-[3px] rounded-r-full bg-alert-soft" />
          )}
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            {isRunning && (
              <span className={cn(CHIP, 'bg-status-progress-soft border-status-progress-border text-status-progress-text')}>
                <span className="h-1.5 w-1.5 rounded-full bg-sage-500 animate-pulse-gentle" />
                Em andamento
              </span>
            )}
            {exec.status === 'completed' && (
              <span className={cn(CHIP, 'bg-status-ready-soft border-status-ready-border text-status-ready-text')}>
                <CheckCircle2 size={11} strokeWidth={1.5} />
                Concluído
              </span>
            )}
            {exec.status === 'abandoned' && (
              <span className={cn(CHIP, 'bg-bone-100 border-bone-200 text-ink-500')}>
                <XCircle size={11} strokeWidth={1.5} />
                Abandonado
              </span>
            )}
            {isCritical && (
              <span className={cn(CHIP, 'bg-status-alert-soft border-status-alert-border text-status-alert-text')}>
                <AlertTriangle size={11} strokeWidth={1.5} />
                Crítico
              </span>
            )}
            {exec.protocol_category && <span className="mono-label !text-[10px]">{exec.protocol_category}</span>}
          </div>
          <h1 className="font-display text-[28px] md:text-[32px] leading-[1.05] tracking-[-0.02em] text-ink-700 mb-3">{exec.protocol_title}</h1>
          <div className="flex items-center gap-3 text-[12px] text-ink-400 flex-wrap">
            <span className="inline-flex items-center gap-1">
              <User size={12} strokeWidth={1.5} />
              {exec.started_by_name ?? '—'}
            </span>
            <span className="text-ink-200">·</span>
            <span className="font-mono tabular-nums">iniciado {formatDateTime(exec.started_at)}</span>
            <span className="text-ink-200">·</span>
            <span className={cn('inline-flex items-center gap-1 font-mono tabular-nums', isRunning && 'text-clay-600')}>
              <Clock size={12} strokeWidth={1.5} />
              {durationLive(exec.started_at, exec.completed_at ?? exec.abandoned_at)}
              <span className="hidden">{tick}</span>
            </span>
          </div>

          {/* Progresso */}
          <div className="mt-5 pt-5 border-t border-bone-200">
            <div className="flex items-end justify-between mb-3 gap-3">
              <div>
                <span className="kicker">Progresso</span>
                <p className="flex items-baseline gap-1.5 mt-1">
                  <CountUp value={completedCount} className="font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
                  <span className="text-sm text-ink-400">de {totalSteps} passos</span>
                </p>
              </div>
              <span className={cn('font-mono text-sm tabular-nums', progress === 100 ? 'text-sage-600' : 'text-clay-600')}>
                {Math.round(progress)}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-bone-200">
              <motion.div
                className={cn('h-full rounded-full', progress === 100 ? 'bg-sage-500' : 'bg-gradient-to-r from-clay-400 to-clay-300')}
                initial={lite ? false : { width: 0 }}
                animate={{ width: `${progress}%` }}
                transition={{ duration: lite ? 0 : 0.7, ease: EASE }}
              />
            </div>
          </div>

          {/* Contexto */}
          {Object.keys(exec.context).length > 0 && (
            <div className="mt-4 flex items-center gap-2 flex-wrap">
              {Object.entries(exec.context).map(([k, v]) => (
                <span key={k} className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border border-bone-200 bg-bone-100">
                  <span className="mono-label !text-[10px]">{k}</span>
                  <span className="text-ink-700">{String(v)}</span>
                </span>
              ))}
            </div>
          )}

          {exec.abandon_reason && (
            <div className="mt-4 px-4 py-3 rounded-[14px] border border-status-alert-border bg-status-alert-soft text-[13px] text-status-alert-text">
              <span className="font-medium">Motivo do abandono:</span> {exec.abandon_reason}
            </div>
          )}

          {exec.notes && (
            <div className="mt-4 pt-4 border-t border-bone-200">
              <p className="kicker mb-1.5">Notas finais</p>
              <p className="text-sm text-ink-700 leading-relaxed">{exec.notes}</p>
            </div>
          )}
        </div>

        {/* Passos */}
        <div className="space-y-2.5">
          {[...exec.steps].sort((a, b) => a.order - b.order).map(step => {
            const completed = completedMap.get(step.order)
            const isCompleted = !!completed
            const isEditing = editingNoteFor === step.order
            const isBusy = busy === step.order

            return (
              <div key={step.order}
                className={cn(
                  'card-luxury p-4 md:p-5 transition-[border-color,opacity] duration-mh-base ease-mh',
                  isCompleted && 'border-sage-200',
                  isBusy && 'opacity-70',
                )}>
                <div className="flex items-start gap-3.5">
                  <button
                    onClick={() => isRunning && !isCompleted && completeStep(step.order)}
                    disabled={!isRunning || isBusy}
                    aria-label={isCompleted ? `Passo ${step.order} concluído` : `Concluir passo ${step.order}`}
                    className="group mt-0.5 flex-shrink-0 rounded-full tap-press disabled:cursor-default"
                  >
                    <StepCheck checked={isCompleted} busy={isBusy} running={isRunning} lite={lite} />
                  </button>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className="font-mono text-[11px] text-ink-300 tabular-nums">
                        {String(step.order).padStart(2, '0')}
                      </span>
                      {isCompleted && (
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] text-sage-600 tabular-nums">
                          <Check size={11} strokeWidth={1.5} />
                          {formatDateTime(completed.completed_at)}
                        </span>
                      )}
                    </div>
                    <p className={cn(
                      'text-sm leading-relaxed transition-colors duration-mh-base ease-mh',
                      isCompleted ? 'text-ink-400' : 'text-ink-700',
                    )}>
                      {step.text}
                    </p>
                    {completed?.notes && !isEditing && (
                      <p className="text-[12px] text-ink-500 mt-2.5 px-3 py-2 rounded-[14px] bg-bone-100 inline-flex items-start gap-1.5">
                        <MessageSquare size={12} strokeWidth={1.5} className="mt-0.5 flex-shrink-0 text-ink-300" />
                        {completed.notes}
                      </p>
                    )}

                    {/* Anotação */}
                    {isRunning && (
                      <div className="mt-2.5">
                        {isEditing ? (
                          <div className="space-y-2 animate-scale-in">
                            <textarea
                              className="input min-h-[60px] resize-none"
                              placeholder="Anotação sobre este passo (opcional)"
                              value={stepNotes[step.order] ?? ''}
                              onChange={e => setStepNotes(s => ({ ...s, [step.order]: e.target.value }))}
                              autoFocus />
                            <div className="flex items-center justify-end gap-1.5">
                              <button onClick={() => setEditingNoteFor(null)}
                                className="cc-btn-ghost !px-3 !py-1.5 !text-xs">Cancelar</button>
                              <button onClick={() => completeStep(step.order, stepNotes[step.order])}
                                disabled={isBusy}
                                className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
                                <Save size={12} strokeWidth={1.5} />
                                {isCompleted ? 'Atualizar nota' : 'Concluir com nota'}
                              </button>
                            </div>
                          </div>
                        ) : !isCompleted ? (
                          <button onClick={() => setEditingNoteFor(step.order)}
                            className="text-[11px] text-ink-400 hover:text-mh-ink-primary inline-flex items-center gap-1 transition-colors duration-mh-fast ease-mh">
                            <MessageSquare size={12} strokeWidth={1.5} />
                            Adicionar anotação
                          </button>
                        ) : (
                          <button onClick={() => {
                            setStepNotes(s => ({ ...s, [step.order]: completed?.notes ?? '' }))
                            setEditingNoteFor(step.order)
                          }}
                            className="text-[11px] text-ink-400 hover:text-mh-ink-primary inline-flex items-center gap-1 transition-colors duration-mh-fast ease-mh">
                            <MessageSquare size={12} strokeWidth={1.5} />
                            {completed?.notes ? 'Editar nota' : 'Adicionar nota'}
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

        {/* Ações (só em in_progress) */}
        {isRunning && (
          <div className="glass p-4 flex items-center justify-between flex-wrap gap-3">
            <button onClick={() => setShowAbandonModal(true)}
              className="cc-btn-ghost !px-3.5 !py-2 !text-xs hover:!text-mh-alert-critical">
              <XCircle size={13} strokeWidth={1.5} />
              Abandonar
            </button>
            <div className="flex items-center gap-3 flex-wrap">
              <span className="mono-label tabular-nums">
                {completedCount === totalSteps ? 'Todos os passos concluídos' : `${totalSteps - completedCount} restantes`}
              </span>
              <button onClick={() => setShowFinishModal(true)}
                disabled={completedCount === 0}
                className="cc-btn-primary">
                <CheckCircle2 size={14} strokeWidth={1.5} />
                Concluir protocolo
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modal concluir */}
      {showFinishModal && (
        <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4 animate-fade-in"
          onClick={() => setShowFinishModal(false)} role="presentation">
          <div role="dialog" aria-modal="true" aria-labelledby="pr-finish-title"
            className="glass-strong liquid-edge w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-scale-in"
            onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 mb-2">
              <div>
                <p className="kicker mb-1">Encerrar</p>
                <h3 id="pr-finish-title" className="font-display text-[22px] leading-tight text-ink-700">Concluir protocolo</h3>
              </div>
              <button onClick={() => setShowFinishModal(false)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
            <p className="mono-label mb-4 tabular-nums">
              {completedCount} de {totalSteps} passos concluídos
            </p>
            <label className="block">
              <span className="cc-label">Notas finais (opcional)</span>
              <textarea className="input min-h-[80px] resize-none" placeholder="O que vale registrar para a próxima vez"
                value={finishNotes} onChange={e => setFinishNotes(e.target.value)} />
            </label>
            <div className="flex items-center justify-end gap-2 mt-5">
              <button onClick={() => setShowFinishModal(false)} className="cc-btn-ghost">Cancelar</button>
              <button onClick={finish} disabled={busy === -1} className="cc-btn-primary">
                {busy === -1
                  ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                  : <CheckCircle2 size={14} strokeWidth={1.5} />}
                Confirmar conclusão
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal abandonar */}
      {showAbandonModal && (
        <div className="fixed inset-0 z-50 bg-ink-900/55 flex items-end md:items-center justify-center p-0 md:p-4 animate-fade-in"
          onClick={() => setShowAbandonModal(false)} role="presentation">
          <div role="dialog" aria-modal="true" aria-labelledby="pr-abandon-title"
            className="glass-strong liquid-edge w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] p-6 animate-scale-in"
            onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 mb-2">
              <div>
                <p className="kicker mb-1 !text-mh-alert-critical">Interromper</p>
                <h3 id="pr-abandon-title" className="font-display text-[22px] leading-tight text-ink-700">Abandonar protocolo</h3>
              </div>
              <button onClick={() => setShowAbandonModal(false)} className="cc-btn-ghost !p-2" aria-label="Fechar">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-sm text-ink-400 mb-4">
              O motivo fica no histórico para auditoria.
            </p>
            <label className="block">
              <span className="cc-label">Motivo</span>
              <textarea className="input min-h-[80px] resize-none" placeholder="Cancelamento liberou o quarto, não precisa realocar o hóspede."
                value={abandonReason} onChange={e => setAbandonReason(e.target.value)} autoFocus />
            </label>
            <div className="flex items-center justify-end gap-2 mt-5">
              <button onClick={() => setShowAbandonModal(false)} className="cc-btn-ghost">Cancelar</button>
              <button onClick={abandon} disabled={busy === -1 || abandonReason.trim().length < 3}
                className="cc-btn-attention">
                <XCircle size={14} strokeWidth={1.5} />
                Confirmar abandono
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Marcador do passo: anel → preenche verdigris e desenha o check. */
function StepCheck({ checked, busy, running, lite }: { checked: boolean; busy: boolean; running: boolean; lite: boolean }) {
  return (
    <span className={cn(
      'relative flex h-6 w-6 items-center justify-center rounded-full border',
      'transition-[background-color,border-color,box-shadow] duration-mh-base ease-mh',
      checked
        ? 'bg-sage-500 border-sage-500 text-bone-50 shadow-[0_0_0_4px_rgba(31,92,94,0.12)]'
        : running
          ? 'border-ink-200 text-ink-300 group-hover:border-sage-400 group-hover:text-mh-brand'
          : 'border-bone-300 text-bone-300',
    )}>
      {busy ? (
        <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
      ) : (
        <AnimatePresence initial={false}>
          {checked && (
            <motion.svg
              key="check"
              viewBox="0 0 24 24"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={lite ? false : { scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.5, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 520, damping: 26 }}
              aria-hidden
            >
              <motion.path
                d="M5 12.5l4.5 4.5L19 7.5"
                initial={lite ? false : { pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.35, ease: EASE, delay: 0.05 }}
              />
            </motion.svg>
          )}
        </AnimatePresence>
      )}
    </span>
  )
}
