'use client'

/** Trilha de auditoria de preços do RMS (manual, autopilot, desfazer). */
import { useCallback, useState } from 'react'
import { Bot, History, Undo2, User } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useTheme } from '@/contexts/ThemeContext'
import { EmptyState } from '@/components/shared/EmptyState'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import type { RateChange } from '@/lib/revenue/types'
import { Pill, SkeletonBlock, formatBRL, formatDateTime, formatDay, formatPct, rpcErrorLabel, todayYmd } from './ui'

export function RmsAuditPanel({ propertyId, canManage, onChanged }: { propertyId: string; canManage: boolean; onChanged?: () => void }) {
  const { tt } = useTheme()
  const { confirm, ConfirmHost } = useConfirm()
  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState<RateChange[]>([])
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('rev_rms_audit', { p_property_id: propertyId, p_limit: 200 })
      if (!error) setRows(((data as { rows?: RateChange[] })?.rows) ?? [])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const undo = async (c: RateChange) => {
    const ok = await confirm({
      title: tt('rev.audit.undoTitle', 'Desfazer esta mudança?'),
      description: `${c.room_type_name} · ${formatDay(c.stay_date)} · ${formatBRL(c.new_price)} → ${formatBRL(c.old_price)}`,
      confirmLabel: tt('rev.audit.undo', 'Desfazer'),
    })
    if (!ok) return
    setBusy(c.id)
    try {
      const { data, error } = await supabase.rpc('rev_rms_undo', { p_property_id: propertyId, p_change_id: c.id })
      const r = data as { ok?: boolean; error?: string } | null
      if (error || !r?.ok) {
        toast.error(rpcErrorLabel(error?.message ?? r?.error))
        return
      }
      toast.success(tt('rev.audit.undone', 'Tarifa restaurada.'))
      await load()
      onChanged?.()
    } finally {
      setBusy(null)
    }
  }

  if (loading) return <SkeletonBlock className="h-72" />
  if (!rows.length) {
    return (
      <div className="card-luxury">
        <EmptyState icon={<History size={24} strokeWidth={1.5} />} title={tt('rev.audit.empty', 'Nenhuma mudança de preço ainda.')} meta="trilha · 0" />
      </div>
    )
  }

  const today = todayYmd()
  return (
    <div className="card-luxury overflow-x-auto">
      <ConfirmHost />
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-bone-200 text-left">
            <th className="px-4 py-3 cc-kicker">{tt('rev.audit.when', 'Quando')}</th>
            <th className="px-3 py-3 cc-kicker">{tt('rev.audit.stay', 'Diária')}</th>
            <th className="px-3 py-3 cc-kicker text-right">{tt('rev.audit.from', 'De')}</th>
            <th className="px-3 py-3 cc-kicker text-right">{tt('rev.audit.to', 'Para')}</th>
            <th className="px-3 py-3 cc-kicker">{tt('rev.audit.who', 'Quem')}</th>
            <th className="px-3 py-3 cc-kicker">{tt('rev.audit.why', 'Motivo')}</th>
            <th className="px-4 py-3" />
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} className="border-b border-bone-100 last:border-0 align-top">
              <td className="px-4 py-2.5 font-mono text-[11px] text-ink-500 whitespace-nowrap">{formatDateTime(c.created_at)}</td>
              <td className="px-3 py-2.5 whitespace-nowrap">
                <div className="font-mono tabular-nums text-ink-700">{formatDay(c.stay_date)}</div>
                <div className="text-[11px] text-ink-400">{c.room_type_name}</div>
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-400">{formatBRL(c.old_price)}</td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-700">
                {formatBRL(c.new_price)}
                <span className="block text-[10px] text-ink-400">{formatPct(c.delta_pct, 1, true)}</span>
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap">
                <span className="inline-flex items-center gap-1 text-ink-600">
                  {c.mode === 'autopilot' ? <Bot size={12} strokeWidth={1.5} /> : <User size={12} strokeWidth={1.5} />}
                  {c.mode === 'autopilot' ? 'autopilot' : c.actor_name ?? '—'}
                </span>
                {c.mode === 'undo' && <div><Pill tone="neutral">{tt('rev.audit.undoLabel', 'desfazer')}</Pill></div>}
                {c.reverted_at && <div><Pill tone="neutral">{tt('rev.audit.reverted', 'desfeita')}</Pill></div>}
              </td>
              <td className="px-3 py-2.5 text-[11.5px] text-ink-500 max-w-[360px]">{c.reason ?? '—'}</td>
              <td className="px-4 py-2.5 text-right">
                {canManage && c.mode !== 'undo' && !c.reverted_at && c.stay_date >= today && (
                  <button type="button" className="cc-btn-ghost !px-2.5 !py-1 !text-xs" disabled={busy === c.id} onClick={() => undo(c)}>
                    <Undo2 size={11} strokeWidth={1.5} /> {tt('rev.audit.undo', 'Desfazer')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
