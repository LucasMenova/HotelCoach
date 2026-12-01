'use client'

/**
 * /staff/checklists/[id] · staff executa um checklist atribuído.
 *
 * Refatorado em 2026-05-04: era 100% mock useData(). Agora real:
 * Reusa a lógica de manager/checklists/[id] mas restrita ao próprio
 * usuário (RLS já filtra; UI esconde controles de gerência).
 */

import { useCallback, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Clock, MapPin, ClipboardList, AlertCircle, Lock,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { CountUp, Reveal } from '@/components/fx/Motion'
import { AnimatedCheck } from '../../_components/AnimatedCheck'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type Execution = {
  id: string
  template_id: string
  property_id: string
  area: string | null
  assigned_to: string | null
  status: 'pending' | 'in_progress' | 'completed' | 'overdue'
  due_date: string
  completed_at: string | null
  completion_percentage: number
}

type Template = { id: string; name: string }
type Item = { id: string; description: string; required: boolean; order_index: number }
type ItemExec = {
  id: string
  execution_id: string
  item_id: string
  completed: boolean
  completed_at: string | null
  notes: string | null
}

export default function StaffChecklistPage() {
  const { id } = useParams() as { id: string }
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser } = useAuth()
  const propertyId = currentProperty?.id

  const [exec, setExec] = useState<Execution | null>(null)
  const [template, setTemplate] = useState<Template | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [itemExecs, setItemExecs] = useState<ItemExec[]>([])
  const [loading, setLoading] = useState(true)
  const [busyItem, setBusyItem] = useState<string | null>(null)
  // Estado visual otimista por item: o check desenha no toque e só volta
  // ao estado do servidor depois que toggleItem (e o reload) terminam.
  const [optimistic, setOptimistic] = useState<Record<string, boolean>>({})

  const load = useCallback(async () => {
    if (!id || !propertyId) return
    setLoading(true)
    try {
      const eRes = await supabase
        .from('checklist_executions')
        .select(`*, checklist_templates(name)`)
        .eq('id', id)
        .eq('property_id', propertyId)
        .single()
      if (eRes.error || !eRes.data) { setLoading(false); return }
      const e: any = eRes.data
      setExec(e as Execution)
      setTemplate(e.checklist_templates as Template)

      const [iRes, ieRes] = await Promise.all([
        supabase.from('checklist_items').select('*').eq('template_id', e.template_id).order('order_index'),
        supabase.from('checklist_item_executions').select('*').eq('execution_id', id),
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
      const { error } = await supabase.from('checklist_item_executions').update({
        completed: newCompleted,
        completed_at: newCompleted ? new Date().toISOString() : null,
      }).eq('id', existing.id)
      if (error) { setBusyItem(null); toast.error(error.message); return }
    } else {
      const { error } = await supabase.from('checklist_item_executions').insert({
        execution_id: exec.id,
        item_id: item.id,
        completed: newCompleted,
        completed_at: newCompleted ? new Date().toISOString() : null,
      })
      if (error) { setBusyItem(null); toast.error(error.message); return }
    }

    // Recalc + update execution
    const total = items.length
    let done = 0
    items.forEach(it => {
      if (it.id === item.id) { if (newCompleted) done++ }
      else if (itemExecMap.get(it.id)?.completed) done++
    })
    const pct = total > 0 ? Math.round((done / total) * 100) : 0
    const newStatus: Execution['status'] = pct === 100 ? 'completed' : pct > 0 ? 'in_progress' : exec.status
    const updates: Record<string, unknown> = { completion_percentage: pct, status: newStatus }
    if (pct === 100 && !exec.completed_at) updates.completed_at = new Date().toISOString()
    await supabase.from('checklist_executions').update(updates).eq('id', exec.id)

    if (pct === 100) toast.success(tt('staffChecklist.allDone', 'Checklist concluído'))
    setBusyItem(null)
    await load()
  }

  async function handleToggle(item: Item, current: boolean) {
    setOptimistic(o => ({ ...o, [item.id]: !current }))
    try {
      await toggleItem(item)
    } finally {
      setOptimistic(o => {
        const next = { ...o }
        delete next[item.id]
        return next
      })
    }
  }

  // Skeleton só na primeira carga; recargas após cada check mantêm a lista.
  if (loading && !exec) {
    return (
      <div>
        <Header />
        <div className="mx-auto max-w-2xl px-4 sm:px-6 py-6 md:py-10 space-y-5" aria-busy="true" aria-live="polite">
          <span className="sr-only">Carregando…</span>
          <div className="h-4 w-20 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
          <div className="card-luxury p-5 space-y-3">
            <div className="h-6 w-2/3 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
            <div className="h-3 w-1/3 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
            <div className="h-2 w-full rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06] mt-5" />
          </div>
          <div className="card-luxury divide-y divide-bone-100">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="px-4 py-4 flex items-center gap-3">
                <div className="w-7 h-7 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
                <div className="h-3.5 flex-1 rounded-full skeleton-shimmer bg-ink-700/[0.06] dark:bg-white/[0.06]" />
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  if (!exec) {
    return (
      <div>
        <Header />
        <div className="mx-auto max-w-2xl px-4 sm:px-6 py-10">
          <div className="card-luxury px-6 py-12 text-center">
            <span className="mx-auto w-14 h-14 rounded-full flex items-center justify-center text-ink-400 bg-white/50 dark:bg-white/[0.06] border border-white/70 dark:border-white/10">
              <ClipboardList size={24} strokeWidth={1.5} />
            </span>
            <p className="font-display text-[24px] text-ink-700 mt-5">Checklist não encontrado.</p>
            <Link href="/staff/tasks" className="cc-btn-secondary mt-6">
              <ArrowLeft size={14} strokeWidth={1.5} />
              Voltar às tarefas
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const isOverdue = new Date(exec.due_date) < new Date() && exec.status !== 'completed'
  const isReadOnly = exec.assigned_to !== currentUser?.id && currentUser?.role === 'staff'
  const pct = exec.completion_percentage
  const doneCount = items.filter(i => itemExecMap.get(i.id)?.completed).length

  return (
    <div>
      <Header />
      <div className="mx-auto max-w-2xl px-4 sm:px-6 py-6 md:py-10 space-y-5">
        <Link
          href="/staff/tasks"
          className="group inline-flex items-center gap-2 text-sm text-ink-400 hover:text-ink-700 transition-colors duration-mh-fast"
        >
          <ArrowLeft size={14} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
          {tt('common.back', 'Voltar')}
        </Link>

        <Reveal>
          <div className="card-luxury liquid-edge p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <p className="kicker">{tt('staffChecklist.kicker', 'Checklist')}</p>
              {isReadOnly && (
                <span className="mono-label inline-flex items-center gap-1">
                  <Lock size={11} strokeWidth={1.5} />
                  {tt('staffChecklist.readOnly', 'somente leitura')}
                </span>
              )}
            </div>
            <h1 className="font-display text-ink-700 text-[28px] md:text-[34px] leading-[1.05] tracking-[-0.02em] mt-2">
              {template?.name ?? exec.template_id}
            </h1>
            <div className="flex items-center gap-3 mt-2.5 text-xs text-ink-400 flex-wrap">
              <span className="inline-flex items-center gap-1">
                <Clock size={12} strokeWidth={1.5} />
                <span className="font-mono tabular-nums">
                  {new Date(exec.due_date).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </span>
              </span>
              {exec.area && (
                <span className="inline-flex items-center gap-1">
                  <MapPin size={12} strokeWidth={1.5} />
                  {exec.area}
                </span>
              )}
              {isOverdue && (
                <span className="inline-flex items-center gap-1 text-status-alert font-medium">
                  <AlertCircle size={12} strokeWidth={1.5} />
                  Atrasado
                </span>
              )}
            </div>

            <div className="mt-5 pt-5 border-t border-bone-100">
              <div className="flex items-end justify-between mb-2.5">
                <span className="mono-label">Progresso</span>
                <span className="font-mono tabular-nums text-ink-700">
                  <CountUp value={doneCount} className="font-display text-[28px] leading-none tracking-[-0.02em]" />
                  <span className="text-ink-400 text-sm">/{items.length}</span>
                  <span className="text-ink-400 text-xs ml-2">{pct}%</span>
                </span>
              </div>
              <div className="h-2 rounded-full bg-ink-700/10 dark:bg-white/10 overflow-hidden">
                <div
                  className={cn(
                    'h-full rounded-full transition-[width] duration-mh-slow ease-mh',
                    pct === 100
                      ? 'bg-sage-500 shadow-[0_0_12px_rgba(43,179,154,0.55)]'
                      : 'bg-gradient-to-r from-sage-500 to-sage-400',
                  )}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          </div>
        </Reveal>

        {items.length === 0 ? (
          <div className="card-luxury px-6 py-10 text-center">
            <p className="font-display text-[22px] text-ink-700">Esse checklist não tem itens.</p>
          </div>
        ) : (
          <ul className="card-luxury overflow-hidden divide-y divide-bone-100">
            {items.map(item => {
              const ie = itemExecMap.get(item.id)
              const checked = ie?.completed ?? false
              const pending = busyItem === item.id || item.id in optimistic
              const shown = optimistic[item.id] ?? checked
              const disabled = pending || isReadOnly || exec.status === 'completed'
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={shown}
                    onClick={() => void handleToggle(item, checked)}
                    disabled={disabled}
                    className={cn(
                      'w-full px-4 py-4 min-h-[64px] flex items-start gap-3.5 text-left',
                      'transition-colors duration-mh-fast ease-mh',
                      !disabled && 'hover:bg-white/40 dark:hover:bg-white/[0.04] active:bg-sage-500/10',
                      shown && 'bg-sage-500/[0.06]',
                      isReadOnly && 'cursor-not-allowed',
                      exec.status === 'completed' && !isReadOnly && 'cursor-default',
                    )}
                  >
                    <AnimatedCheck checked={shown} size={28} className="mt-px" />
                    <div className="flex-1 min-w-0 pt-0.5">
                      <p
                        className={cn(
                          'text-[15px] leading-snug transition-colors duration-mh-base ease-mh',
                          shown ? 'text-ink-400 line-through decoration-ink-300/60' : 'text-ink-700',
                        )}
                      >
                        {item.description}
                        {item.required && !shown && (
                          <span className="text-clay-500 ml-1" aria-label="obrigatório">*</span>
                        )}
                      </p>
                      {ie?.completed_at && checked && (
                        <p className="font-mono text-[10.5px] tabular-nums text-ink-400 mt-1">
                          {new Date(ie.completed_at).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        </p>
                      )}
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {pct === 100 && exec.completed_at && (
          <div className="cc-card-agora p-6 text-center" role="status">
            <AnimatedCheck checked size={52} className="mx-auto" />
            <p className="font-display text-[24px] text-ink-700 mt-4">Checklist concluído</p>
            <p className="mono-label mt-2">
              {new Date(exec.completed_at).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
