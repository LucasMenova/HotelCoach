'use client'

/**
 * /manager/checklists/[id] · detalhe + execução de itens.
 *
 * Refatorado em 2026-05-04: era 100% mock useData(). Agora real.
 *
 * Pipeline:
 *   1. Carrega checklist_executions (header) + checklist_items (template)
 *      + checklist_item_executions (status real de cada item)
 *   2. Toggle por item → UPDATE/INSERT em checklist_item_executions
 *   3. Recalcula completion_percentage e UPDATE em checklist_executions
 *
 * Visual: o skeleton só aparece na primeira carga — recarregar após um
 * toggle mantém a lista montada pra que o check desenhe e a barra avance.
 */

import { useCallback, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  ArrowLeft, CheckCircle2, Clock, User, MapPin, ClipboardList,
  AlertCircle, Loader2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { EmptyState } from '@/components/shared/EmptyState'
import { CountUp } from '@/components/fx/Motion'
import { useFx } from '@/components/fx/FxProvider'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Execution = {
  id: string
  template_id: string
  property_id: string
  area: string | null
  assigned_to: string | null
  assigned_to_name: string | null
  status: 'pending' | 'in_progress' | 'completed' | 'overdue' | 'cancelled'
  due_date: string
  completed_at: string | null
  completion_percentage: number
  created_at: string
}

type Template = { id: string; name: string; area: string | null }
type Item = { id: string; template_id: string; description: string; required: boolean; order_index: number }
type ItemExec = {
  id: string
  execution_id: string
  item_id: string
  completed: boolean
  completed_at: string | null
  notes: string | null
}

const EASE = [0.2, 0.8, 0.2, 1] as const

export default function ChecklistDetailPage() {
  const { id } = useParams() as { id: string }
  const router = useRouter()
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { mode: fxMode } = useFx()
  const reducedMotion = useReducedMotion()
  const lite = fxMode === 'lite' || !!reducedMotion
  const propertyId = currentProperty?.id

  const [exec, setExec] = useState<Execution | null>(null)
  const [template, setTemplate] = useState<Template | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [itemExecs, setItemExecs] = useState<ItemExec[]>([])
  const [loading, setLoading] = useState(true)
  const [busyItem, setBusyItem] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!id || !propertyId) return
    setLoading(true)
    try {
      const eRes = await supabase
        .from('checklist_executions')
        .select(`*, checklist_templates(name, area)`)
        .eq('id', id)
        .eq('property_id', propertyId)
        .single()
      if (eRes.error || !eRes.data) { setLoading(false); return }
      const e: any = eRes.data
      setExec(e as Execution)
      setTemplate(e.checklist_templates as Template)

      const [iRes, ieRes] = await Promise.all([
        supabase
          .from('checklist_items')
          .select('*')
          .eq('template_id', e.template_id)
          .order('order_index'),
        supabase
          .from('checklist_item_executions')
          .select('*')
          .eq('execution_id', id),
      ])
      if (iRes.data) setItems(iRes.data as Item[])
      if (ieRes.data) setItemExecs(ieRes.data as ItemExec[])
    } finally {
      setLoading(false)
    }
  }, [id, propertyId])

  usePageBootstrap(load, setLoading)

  const itemExecMap = useMemo(() => {
    const m = new Map<string, ItemExec>()
    itemExecs.forEach(ie => m.set(ie.item_id, ie))
    return m
  }, [itemExecs])

  async function toggleItem(item: Item) {
    if (!exec) return
    setBusyItem(item.id)
    const existing = itemExecMap.get(item.id)
    const newCompleted = !(existing?.completed ?? false)

    if (existing) {
      const { error } = await supabase
        .from('checklist_item_executions')
        .update({
          completed: newCompleted,
          completed_at: newCompleted ? new Date().toISOString() : null,
        })
        .eq('id', existing.id)
      if (error) { setBusyItem(null); toast.error(error.message); return }
    } else {
      const { error } = await supabase
        .from('checklist_item_executions')
        .insert({
          execution_id: exec.id,
          item_id: item.id,
          completed: newCompleted,
          completed_at: newCompleted ? new Date().toISOString() : null,
        })
      if (error) { setBusyItem(null); toast.error(error.message); return }
    }

    // Recalcula percentage e atualiza execution
    const total = items.length
    let done = 0
    items.forEach(it => {
      if (it.id === item.id) {
        if (newCompleted) done++
      } else if (itemExecMap.get(it.id)?.completed) {
        done++
      }
    })
    const pct = total > 0 ? Math.round((done / total) * 100) : 0
    const newStatus: Execution['status'] =
      pct === 100 ? 'completed' :
      pct > 0 ? 'in_progress' : exec.status

    const updates: Record<string, unknown> = {
      completion_percentage: pct,
      status: newStatus,
    }
    if (pct === 100 && !exec.completed_at) updates.completed_at = new Date().toISOString()

    await supabase.from('checklist_executions').update(updates).eq('id', exec.id)
    setBusyItem(null)
    await load()
  }

  if (loading && !exec) {
    return (
      <div className="page-enter min-h-screen">
        <Header />
        <div className="mx-auto max-w-3xl px-4 md:px-8 py-8 space-y-4" aria-busy="true">
          <div className="h-5 w-20 rounded-full bg-bone-100 skeleton-shimmer" />
          <div className="card-luxury p-6 space-y-4">
            <div className="h-8 w-2/3 rounded-full bg-bone-100 skeleton-shimmer" />
            <div className="h-3 w-1/2 rounded-full bg-bone-100 skeleton-shimmer" />
            <div className="h-2 w-full rounded-full bg-bone-100 skeleton-shimmer" />
          </div>
          <div className="card-luxury p-4 space-y-2">
            {[0, 1, 2, 3].map(i => <div key={i} className="h-12 rounded-[14px] bg-bone-100 skeleton-shimmer" />)}
          </div>
        </div>
      </div>
    )
  }

  if (!exec) {
    return (
      <div className="page-enter min-h-screen">
        <Header />
        <div className="mx-auto max-w-3xl px-4 md:px-8 py-10">
          <div className="card-luxury">
            <EmptyState
              icon={<ClipboardList size={28} strokeWidth={1.5} />}
              title="Checklist não encontrado."
              meta={`id · ${id}`}
              action={
                <Link href="/manager/checklists" className="cc-btn-secondary">
                  <ArrowLeft size={14} strokeWidth={1.5} />
                  Voltar aos checklists
                </Link>
              }
            />
          </div>
        </div>
      </div>
    )
  }

  const isOverdue = new Date(exec.due_date) < new Date() && exec.status !== 'completed'
  const pct = exec.completion_percentage
  const doneCount = items.filter(i => itemExecMap.get(i.id)?.completed).length

  return (
    <div className="page-enter min-h-screen">
      <Header />
      <div className="mx-auto max-w-3xl px-4 md:px-8 py-8 space-y-5">
        <Link
          href="/manager/checklists"
          className="cc-btn-ghost !px-3 !py-1.5 !text-xs -ml-2"
        >
          <ArrowLeft size={14} strokeWidth={1.5} />
          {tt('common.back', 'Voltar')}
        </Link>

        {/* Hero */}
        <div className="card-luxury liquid-edge p-6">
          <p className="kicker mb-2">Checklist{exec.area ? ` · ${exec.area}` : ''}</p>
          <h1 className="font-display text-ink-700 text-[28px] md:text-[34px] leading-[1.05] tracking-[-0.02em]">
            {template?.name ?? exec.template_id}
          </h1>
          <div className="flex items-center gap-3 mt-3 text-[11px] text-ink-400 flex-wrap">
            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
              <Clock size={12} strokeWidth={1.5} />
              {new Date(exec.due_date).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </span>
            {exec.area && (
              <span className="inline-flex items-center gap-1">
                <MapPin size={12} strokeWidth={1.5} />
                {exec.area}
              </span>
            )}
            {exec.assigned_to_name && (
              <span className="inline-flex items-center gap-1">
                <User size={12} strokeWidth={1.5} />
                {exec.assigned_to_name}
              </span>
            )}
            {isOverdue && (
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border bg-status-alert-soft text-status-alert-text border-status-alert-border">
                <AlertCircle size={11} strokeWidth={1.5} />
                Atrasado
              </span>
            )}
          </div>

          {/* Progresso */}
          <div className="mt-5 pt-5 border-t border-bone-200">
            <div className="flex items-end justify-between mb-3 gap-3">
              <div>
                <span className="kicker">Progresso</span>
                <p className="flex items-baseline gap-1.5 mt-1">
                  <CountUp value={doneCount} className="font-display text-[32px] leading-none tracking-[-0.02em] text-ink-700 tabular-nums" />
                  <span className="text-sm text-ink-400">de {items.length} itens</span>
                </p>
              </div>
              <span className={cn('font-mono text-sm tabular-nums', pct === 100 ? 'text-sage-600' : 'text-clay-600')}>
                {pct}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-bone-200">
              <motion.div
                className={cn('h-full rounded-full', pct === 100 ? 'bg-sage-500' : 'bg-gradient-to-r from-clay-400 to-clay-300')}
                initial={lite ? false : { width: 0 }}
                animate={{ width: `${pct}%` }}
                transition={{ duration: lite ? 0 : 0.7, ease: EASE }}
              />
            </div>
          </div>
        </div>

        {/* Itens */}
        {items.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              title="Sem itens cadastrados."
              description="Adicione itens ao template para executar este checklist."
            />
          </div>
        ) : (
          <div className="card-luxury divide-y divide-bone-100 overflow-hidden stagger-in">
            {items.map(item => {
              const ie = itemExecMap.get(item.id)
              const checked = ie?.completed ?? false
              const isBusy = busyItem === item.id
              return (
                <button
                  key={item.id}
                  onClick={() => toggleItem(item)}
                  disabled={isBusy || exec.status === 'completed'}
                  aria-pressed={checked}
                  className={cn(
                    'group w-full px-4 md:px-5 py-4 flex items-start gap-3.5 text-left',
                    'transition-colors duration-mh-base ease-mh',
                    'hover:bg-sage-500/[0.06] disabled:cursor-default',
                    checked && 'bg-sage-500/[0.05]',
                  )}
                >
                  <CheckDot checked={checked} busy={isBusy} lite={lite} />
                  <div className="flex-1 min-w-0 pt-0.5">
                    <p className={cn(
                      'text-sm transition-colors duration-mh-base ease-mh',
                      checked ? 'text-ink-400 line-through decoration-ink-200' : 'text-ink-700',
                    )}>
                      {item.description}
                      {item.required && !checked && (
                        <span className="text-clay-600 ml-1" aria-label="obrigatório">*</span>
                      )}
                    </p>
                    {ie?.completed_at && (
                      <p className="mono-label !text-[10px] mt-1 tabular-nums">
                        {new Date(ie.completed_at).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </p>
                    )}
                  </div>
                </button>
              )
            })}
          </div>
        )}

        <AnimatePresence>
          {pct === 100 && exec.completed_at && (
            <motion.div
              key="done"
              initial={lite ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0, transitionEnd: { transform: 'none' } }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.5, ease: EASE }}
              className="cc-card-agora p-5 flex items-center gap-4"
            >
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-sage-500 text-bone-50">
                <CheckCircle2 size={20} strokeWidth={1.5} />
              </span>
              <div>
                <p className="font-display text-[18px] text-ink-700 leading-tight">Checklist concluído.</p>
                <p className="mono-label mt-1 tabular-nums">
                  {new Date(exec.completed_at).toLocaleString(getBcpLocaleNow())}
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

/** Bolinha de check: preenche em verdigris e desenha o traço ao marcar. */
function CheckDot({ checked, busy, lite }: { checked: boolean; busy: boolean; lite: boolean }) {
  return (
    <span className={cn(
      'relative flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border',
      'transition-[background-color,border-color,box-shadow] duration-mh-base ease-mh',
      checked
        ? 'bg-sage-500 border-sage-500 text-bone-50 shadow-[0_0_0_4px_rgba(31,92,94,0.12)]'
        : 'border-ink-200 text-ink-300 group-hover:border-sage-400',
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
