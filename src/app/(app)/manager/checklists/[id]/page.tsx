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
 */

import { useCallback, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, CheckCircle2, Circle, Clock, User, MapPin, ClipboardList,
  AlertCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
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

export default function ChecklistDetailPage() {
  const { id } = useParams() as { id: string }
  const router = useRouter()
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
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

  if (loading) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header />
        <div className="px-6 py-12 max-w-3xl mx-auto text-center text-sm text-ink-400">Carregando…</div>
      </div>
    )
  }

  if (!exec) {
    return (
      <div className="page-enter min-h-screen glass-canvas">
        <Header />
        <div className="px-6 py-12 max-w-3xl mx-auto text-center">
          <ClipboardList size={32} strokeWidth={1.5} className="mx-auto text-ink-300 mb-3" />
          <p className="font-display text-lg text-ink-700 mb-4">Checklist não encontrado.</p>
          <Link href="/manager/checklists" className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-700">
            <ArrowLeft size={14} strokeWidth={1.5} />
            Voltar
          </Link>
        </div>
      </div>
    )
  }

  const isOverdue = new Date(exec.due_date) < new Date() && exec.status !== 'completed'
  const pct = exec.completion_percentage

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header />
      <div className="mx-auto max-w-3xl px-4 md:px-8 py-6 space-y-4 animate-fade-in">
        <Link
          href="/manager/checklists"
          className="inline-flex items-center gap-2 text-sm text-ink-500 hover:text-ink-700 transition-colors"
        >
          <ArrowLeft size={14} strokeWidth={1.5} />
          {tt('common.back', 'Voltar')}
        </Link>

        {/* Hero */}
        <div className="card-luxury p-5">
          <h1 className="font-display text-ink-700 text-[24px] tracking-[-0.015em]">
            {template?.name ?? exec.template_id}
          </h1>
          <div className="flex items-center gap-3 mt-2 text-[11px] text-ink-500 flex-wrap">
            <span className="inline-flex items-center gap-1">
              <Clock size={11} strokeWidth={1.5} />
              {new Date(exec.due_date).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </span>
            {exec.area && (
              <span className="inline-flex items-center gap-1">
                <MapPin size={11} strokeWidth={1.5} />
                {exec.area}
              </span>
            )}
            {exec.assigned_to_name && (
              <span className="inline-flex items-center gap-1">
                <User size={11} strokeWidth={1.5} />
                {exec.assigned_to_name}
              </span>
            )}
            {isOverdue && (
              <span className="inline-flex items-center gap-1 text-clay-700 font-medium">
                <AlertCircle size={11} strokeWidth={1.5} />
                Atrasado
              </span>
            )}
          </div>

          {/* Progress */}
          <div className="mt-4 pt-4 border-t border-bone-100">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] uppercase tracking-[0.14em] text-ink-500 font-medium">
                Progresso
              </span>
              <span className="font-mono tabular-nums text-sm text-ink-700">
                {items.filter(i => itemExecMap.get(i.id)?.completed).length}/{items.length}
                <span className="text-ink-400 ml-1">· {pct}%</span>
              </span>
            </div>
            <div className="h-2 bg-bone-100 rounded-full overflow-hidden">
              <div
                className={cn(
                  'h-full transition-all duration-500',
                  pct === 100 ? 'bg-sage-500' : pct > 0 ? 'bg-sage-300' : 'bg-bone-200',
                )}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Items */}
        {items.length === 0 ? (
          <div className="card-luxury p-12 text-center">
            <p className="text-sm text-ink-500">Esse checklist não tem itens cadastrados.</p>
          </div>
        ) : (
          <div className="card-luxury divide-y divide-bone-100 stagger-in">
            {items.map(item => {
              const ie = itemExecMap.get(item.id)
              const checked = ie?.completed ?? false
              return (
                <button
                  key={item.id}
                  onClick={() => toggleItem(item)}
                  disabled={busyItem === item.id || exec.status === 'completed'}
                  className={cn(
                    'w-full p-4 flex items-start gap-3 text-left hover:bg-bone-50/40 transition-colors',
                    busyItem === item.id && 'opacity-50',
                    checked && 'bg-sage-50/40',
                  )}
                >
                  {checked ? (
                    <CheckCircle2 size={18} strokeWidth={1.5} className="text-sage-600 flex-shrink-0 mt-0.5" />
                  ) : (
                    <Circle size={18} strokeWidth={1.5} className="text-ink-300 flex-shrink-0 mt-0.5" />
                  )}
                  <div className="flex-1 min-w-0">
                    <p className={cn(
                      'text-sm',
                      checked ? 'text-ink-400 line-through' : 'text-ink-700',
                    )}>
                      {item.description}
                      {item.required && !checked && (
                        <span className="text-clay-700 ml-1">*</span>
                      )}
                    </p>
                    {ie?.completed_at && (
                      <p className="text-[10px] text-ink-400 font-mono mt-0.5">
                        {new Date(ie.completed_at).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </p>
                    )}
                  </div>
                </button>
              )
            })}
          </div>
        )}

        {pct === 100 && exec.completed_at && (
          <div className="card-luxury p-5 bg-sage-50 border-sage-200 text-center">
            <CheckCircle2 size={28} strokeWidth={1.5} className="mx-auto text-sage-600 mb-2" />
            <p className="font-medium text-sage-700">Checklist concluído</p>
            <p className="text-[11px] text-sage-700/80 mt-1 font-mono">
              {new Date(exec.completed_at).toLocaleString(getBcpLocaleNow())}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
