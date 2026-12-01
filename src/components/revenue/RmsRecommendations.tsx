'use client'

/**
 * RMS · recomendações de preço por data × tipo de quarto, sempre explicadas.
 * Aplicar (com ajuste opcional do preço, dentro de piso/teto), rejeitar com
 * motivo, aplicar em lote e gerar de novo. Tudo persiste via RPC (migration 119).
 */
import { useCallback, useMemo, useState } from 'react'
import {
  ArrowDownRight, ArrowUpRight, BedDouble, Calendar, Check, ChevronDown, Gauge, RefreshCw, Sparkles, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import type { RmsListResponse, RmsRecommendation } from '@/lib/revenue/types'
import {
  DriverBars, Field, Pill, Segmented, SkeletonBlock, formatBRL, formatDateTime, formatDay, formatPct, rpcErrorLabel,
  todayYmd,
} from './ui'

type Filter = 'actionable' | 'increase' | 'decrease' | 'decided'

export function RmsRecommendations({
  propertyId,
  canManage,
  onChanged,
}: {
  propertyId: string
  canManage: boolean
  onChanged?: () => void
}) {
  const { tt } = useTheme()
  const { confirm, ConfirmHost } = useConfirm()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<RmsListResponse | null>(null)
  const [decided, setDecided] = useState<RmsRecommendation[]>([])
  const [filter, setFilter] = useState<Filter>('actionable')
  const [horizon, setHorizon] = useState<14 | 30 | 60>(30)
  const [busy, setBusy] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState<string | null>(null)
  const [editing, setEditing] = useState<RmsRecommendation | null>(null)
  const [editPrice, setEditPrice] = useState('')
  const [rejecting, setRejecting] = useState<RmsRecommendation | null>(null)
  const [feedback, setFeedback] = useState('')
  const [loadError, setLoadError] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [pend, dec] = await Promise.all([
        supabase.rpc('rev_rms_list', {
          p_property_id: propertyId, p_from: todayYmd(), p_to: todayYmd(horizon - 1), p_status: 'pending',
        }),
        supabase.rpc('rev_rms_list', {
          p_property_id: propertyId, p_from: todayYmd(-30), p_to: todayYmd(90), p_status: 'decided',
        }),
      ])
      setLoadError(!!pend.error)
      if (!pend.error) setData(pend.data as RmsListResponse)
      if (!dec.error) setDecided(((dec.data as RmsListResponse)?.rows ?? []).slice().reverse())
      setSelected(new Set())
    } finally {
      setLoading(false)
    }
  }, [propertyId, horizon])

  usePageBootstrap(load, setLoading)

  const rows = useMemo(() => {
    const all = data?.rows ?? []
    if (filter === 'decided') return decided
    return all.filter((r) =>
      filter === 'increase' ? r.action === 'increase' : filter === 'decrease' ? r.action === 'decrease' : r.action !== 'hold',
    )
  }, [data, decided, filter])

  const byDate = useMemo(() => {
    const m = new Map<string, RmsRecommendation[]>()
    for (const r of rows) {
      const list = m.get(r.stay_date) ?? []
      list.push(r)
      m.set(r.stay_date, list)
    }
    return Array.from(m.entries()).sort((a, b) => (filter === 'decided' ? b[0].localeCompare(a[0]) : a[0].localeCompare(b[0])))
  }, [rows, filter])

  const generate = async () => {
    setBusy('generate')
    try {
      const { data: res, error } = await supabase.rpc('rev_rms_generate', { p_property_id: propertyId, p_horizon_days: horizon })
      if (error) {
        toast.error(rpcErrorLabel(error.message))
        return
      }
      const r = res as { changes: number; autopilot_applied: number; mode: string }
      toast.success(
        r.mode === 'autopilot'
          ? `${r.changes} recomendações · ${r.autopilot_applied} aplicadas pelo autopilot`
          : `${r.changes} recomendações geradas`,
      )
      await load()
      onChanged?.()
    } finally {
      setBusy(null)
    }
  }

  const apply = async (rec: RmsRecommendation, price?: number) => {
    setBusy(rec.id)
    try {
      const { data: res, error } = await supabase.rpc('rev_rms_apply', {
        p_property_id: propertyId, p_recommendation_id: rec.id, p_price: price ?? null,
      })
      const r = res as { ok?: boolean; error?: string; new_price?: number } | null
      if (error || !r?.ok) {
        toast.error(rpcErrorLabel(error?.message ?? r?.error))
        return
      }
      toast.success(`${rec.room_type_name} · ${formatDay(rec.stay_date)} · ${formatBRL(r.new_price ?? price ?? rec.recommended_price)}`)
      setEditing(null)
      await load()
      onChanged?.()
    } finally {
      setBusy(null)
    }
  }

  const reject = async () => {
    if (!rejecting) return
    setBusy(rejecting.id)
    try {
      const { data: res, error } = await supabase.rpc('rev_rms_reject', {
        p_property_id: propertyId, p_recommendation_id: rejecting.id, p_feedback: feedback.trim() || null,
      })
      const r = res as { ok?: boolean; error?: string } | null
      if (error || !r?.ok) {
        toast.error(rpcErrorLabel(error?.message ?? r?.error))
        return
      }
      toast.success(tt('rev.rms.rejected', 'Recomendação rejeitada.'))
      setRejecting(null)
      setFeedback('')
      await load()
      onChanged?.()
    } finally {
      setBusy(null)
    }
  }

  const applyBulk = async () => {
    const ids = Array.from(selected)
    if (!ids.length) return
    const ok = await confirm({
      title: tt('rev.rms.bulkTitle', 'Aplicar recomendações selecionadas?'),
      description: `${ids.length} ${tt('rev.rms.bulkDesc', 'tarifas serão alteradas em todos os planos ativos, preservando a diferença entre eles. Cada mudança fica na trilha e pode ser desfeita.')}`,
      confirmLabel: tt('rev.rms.bulkConfirm', 'Aplicar'),
    })
    if (!ok) return
    setBusy('bulk')
    try {
      const { data: res, error } = await supabase.rpc('rev_rms_apply_bulk', { p_property_id: propertyId, p_ids: ids })
      const r = res as { ok?: boolean; applied?: number; failed?: { id: string; error: string }[] } | null
      if (error || !r?.ok) {
        toast.error(rpcErrorLabel(error?.message))
        return
      }
      toast.success(`${r.applied ?? 0} ${tt('rev.rms.bulkDone', 'tarifas aplicadas')}${r.failed?.length ? ` · ${r.failed.length} ${tt('rev.rms.bulkFailed', 'recusadas')}` : ''}`)
      await load()
      onChanged?.()
    } finally {
      setBusy(null)
    }
  }

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const counts = data?.counts
  const lastRun = data?.last_run

  return (
    <div className="space-y-6">
      <ConfirmHost />
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented<Filter>
            label={tt('rev.rms.filter', 'Filtro')}
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'actionable', label: tt('rev.rms.all', 'A decidir'), count: counts?.pending ?? 0 },
              { value: 'increase', label: tt('rev.rms.up', 'Subir'), count: counts?.increase ?? 0, dot: 'bg-sage-500' },
              { value: 'decrease', label: tt('rev.rms.down', 'Baixar'), count: counts?.decrease ?? 0, dot: 'bg-clay-400' },
              { value: 'decided', label: tt('rev.rms.decided', 'Decididas'), count: decided.length },
            ]}
          />
          <Segmented<14 | 30 | 60>
            label={tt('rev.rms.window', 'Janela')}
            value={horizon}
            onChange={setHorizon}
            options={[14, 30, 60].map((n) => ({ value: n as 14 | 30 | 60, label: <><span className="font-mono">{n}</span> {tt('rev.days', 'dias')}</> }))}
          />
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {selected.size > 0 && (
              <button type="button" onClick={applyBulk} disabled={busy === 'bulk'} className="cc-btn-secondary !py-2">
                <Check size={14} strokeWidth={1.5} />
                {tt('rev.rms.applySelected', 'Aplicar')} {selected.size}
              </button>
            )}
            <button type="button" onClick={generate} disabled={busy === 'generate'} className="cc-btn-primary !py-2">
              <RefreshCw size={14} strokeWidth={1.5} className={cn(busy === 'generate' && 'animate-spin')} />
              {busy === 'generate' ? tt('rev.rms.generating', 'Gerando…') : tt('rev.rms.generate', 'Gerar recomendações')}
            </button>
          </div>
        )}
      </div>

      {lastRun && (
        <p className="mono-label">
          {tt('rev.rms.lastRun', 'última geração')} · {formatDateTime(lastRun.generated_at)} · {lastRun.strategy} ·{' '}
          {lastRun.mode === 'autopilot'
            ? `autopilot · ${lastRun.autopilot_applied} ${tt('rev.rms.autoApplied', 'aplicadas')}`
            : tt('rev.rms.manualMode', 'modo manual')}
        </p>
      )}

      {loadError && !loading && (
        <p className="text-sm text-status-alert-text">
          {tt('rev.loadError', 'Não foi possível carregar. Tente de novo em um momento.')}
        </p>
      )}

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3" aria-busy="true">
          {[0, 1, 2, 3].map((i) => <SkeletonBlock key={i} className="h-44" />)}
          <span className="sr-only">{tt('common.loading', 'Carregando')}</span>
        </div>
      ) : byDate.length === 0 ? (
        <div className="card-luxury">
          <EmptyState
            icon={<Sparkles size={24} strokeWidth={1.5} className="text-sage-500" />}
            title={filter === 'decided' ? tt('rev.rms.emptyDecided', 'Nenhuma decisão ainda.') : tt('rev.rms.empty', 'Nada a decidir nesta janela.')}
            description={
              filter === 'decided'
                ? undefined
                : tt('rev.rms.emptyDesc', 'Gere de novo depois de novas reservas ou coletas do comp set.')
            }
            meta={`${tt('rev.rms.window', 'janela')} · ${horizon} ${tt('rev.days', 'dias')}`}
          />
        </div>
      ) : (
        <div className="space-y-7">
          {byDate.map(([date, items]) => (
            <section key={date}>
              <div className="flex items-center gap-3 mb-3">
                <Calendar size={14} strokeWidth={1.5} className="text-ink-300" />
                <h3 className="font-mono text-[12px] uppercase tracking-[0.08em] text-ink-600">{formatDay(date)}</h3>
                {items[0]?.event_name && <Pill tone="brand">{items[0].event_name}</Pill>}
                <div className="flex-1 cc-rule" />
                <span className="mono-label">
                  {items.length} {items.length === 1 ? tt('rev.type', 'tipo') : tt('rev.types', 'tipos')}
                </span>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {items.map((r) => (
                  <RecCard
                    key={r.id}
                    rec={r}
                    canManage={canManage && r.status === 'pending'}
                    busy={busy === r.id}
                    selected={selected.has(r.id)}
                    expanded={expanded === r.id}
                    onToggleSelect={() => toggle(r.id)}
                    onExpand={() => setExpanded(expanded === r.id ? null : r.id)}
                    onApply={() => apply(r)}
                    onEdit={() => {
                      setEditing(r)
                      setEditPrice(String(r.recommended_price))
                    }}
                    onReject={() => {
                      setRejecting(r)
                      setFeedback('')
                    }}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={tt('rev.rms.adjustTitle', 'Ajustar e aplicar')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setEditing(null)}>{tt('common.cancel', 'Cancelar')}</button>
            <button
              type="button"
              className="cc-btn-primary"
              disabled={!editing || busy === editing?.id}
              onClick={() => editing && apply(editing, Number(editPrice.replace(',', '.')))}
            >
              <Check size={14} strokeWidth={1.5} /> {tt('rev.rms.apply', 'Aplicar')}
            </button>
          </div>
        }
      >
        {editing && (
          <div className="space-y-4">
            <p className="text-sm text-ink-500">
              {editing.room_type_name} · {formatDay(editing.stay_date)} · {tt('rev.rms.current', 'atual')} {formatBRL(editing.current_price)}
            </p>
            <Field
              label={tt('rev.rms.newPrice', 'Nova tarifa (R$)')}
              hint={`${tt('rev.rms.limits', 'Piso')} ${formatBRL(editing.floor_price)} · ${tt('rev.rms.ceiling', 'teto')} ${formatBRL(editing.ceiling_price)}`}
            >
              <input
                className="cc-input font-mono"
                inputMode="decimal"
                value={editPrice}
                onChange={(e) => setEditPrice(e.target.value)}
                autoFocus
              />
            </Field>
          </div>
        )}
      </Modal>

      <Modal
        open={!!rejecting}
        onClose={() => setRejecting(null)}
        title={tt('rev.rms.rejectTitle', 'Rejeitar recomendação')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setRejecting(null)}>{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" className="cc-btn-secondary" disabled={!rejecting || busy === rejecting?.id} onClick={reject}>
              <X size={14} strokeWidth={1.5} /> {tt('rev.rms.reject', 'Rejeitar')}
            </button>
          </div>
        }
      >
        {rejecting && (
          <div className="space-y-4">
            <p className="text-sm text-ink-500">
              {rejecting.room_type_name} · {formatDay(rejecting.stay_date)} · {formatBRL(rejecting.current_price)} → {formatBRL(rejecting.recommended_price)}
            </p>
            <Field label={tt('rev.rms.why', 'Motivo (opcional)')} hint={tt('rev.rms.whyHint', 'Fica na trilha e ajuda a calibrar a estratégia.')}>
              <textarea
                className="cc-input min-h-[88px]"
                maxLength={500}
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder={tt('rev.rms.whyPlaceholder', 'Grupo negociado, evento cancelado, obra no quarteirão…')}
              />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  )
}

function RecCard({
  rec, canManage, busy, selected, expanded, onToggleSelect, onExpand, onApply, onEdit, onReject,
}: {
  rec: RmsRecommendation
  canManage: boolean
  busy: boolean
  selected: boolean
  expanded: boolean
  onToggleSelect: () => void
  onExpand: () => void
  onApply: () => void
  onEdit: () => void
  onReject: () => void
}) {
  const { tt } = useTheme()
  const up = rec.action === 'increase'
  const occ = Math.max(0, Math.min(100, Number(rec.occupancy_pct) || 0))
  const decidedPrice = rec.status === 'applied' ? rec.applied_price : null
  return (
    <div className={cn('card-luxury p-4 md:p-5 transition-shadow duration-mh-fast ease-mh', selected && 'ring-1 ring-sage-400/60')}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          {canManage && (
            <input
              type="checkbox"
              checked={selected}
              onChange={onToggleSelect}
              aria-label={`${tt('rev.rms.select', 'Selecionar')} ${rec.room_type_name} ${formatDay(rec.stay_date)}`}
              className="mt-1 h-3.5 w-3.5 accent-[color:var(--color-brand)]"
            />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <BedDouble size={14} strokeWidth={1.5} className="text-ink-400 shrink-0" />
              <p className="text-sm font-medium text-ink-700 truncate">{rec.room_type_name}</p>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[11px] tabular-nums text-ink-400">
              <span>{rec.otb}/{rec.inventory}</span>
              <span className="text-ink-200">·</span>
              <span>{rec.pickup_7d} {tt('rev.rms.in7d', 'em 7d')}</span>
              {rec.comp_median !== null && (
                <>
                  <span className="text-ink-200">·</span>
                  <span>comp {formatBRL(rec.comp_median)}</span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          {rec.status === 'pending' ? (
            <Pill tone={up ? 'up' : rec.action === 'decrease' ? 'down' : 'neutral'}>
              {up ? <ArrowUpRight size={11} strokeWidth={1.5} /> : <ArrowDownRight size={11} strokeWidth={1.5} />}
              {formatPct(rec.delta_pct, 0, true)}
            </Pill>
          ) : (
            <Pill tone={rec.status === 'applied' ? 'brand' : 'neutral'}>
              {rec.status === 'applied'
                ? rec.apply_mode === 'autopilot' ? tt('rev.rms.byAutopilot', 'autopilot') : tt('rev.rms.appliedLabel', 'aplicada')
                : tt('rev.rms.rejectedLabel', 'rejeitada')}
            </Pill>
          )}
          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-ink-400" title={tt('rev.rms.confidence', 'Confiança')}>
            <Gauge size={10} strokeWidth={1.5} /> {Math.round(rec.confidence * 100)}%
          </span>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <div className="flex-1 h-1 rounded-full bg-ink-700/[0.08] dark:bg-bone-100/10 overflow-hidden">
          <div
            className={cn('h-full rounded-full', occ >= 80 ? 'bg-sage-500' : occ >= 50 ? 'bg-ink-300' : 'bg-clay-400')}
            style={{ width: `${occ}%` }}
          />
        </div>
        <span className="font-mono text-[11px] tabular-nums text-ink-500">{occ.toFixed(0)}%</span>
      </div>

      <p className="mt-3 text-[12.5px] leading-snug text-ink-500">{rec.explanation}</p>
      {rec.feedback && <p className="mt-1.5 text-[11.5px] text-ink-400">“{rec.feedback}”</p>}

      <button
        type="button"
        onClick={onExpand}
        aria-expanded={expanded}
        className="mt-2 inline-flex items-center gap-1 text-[11px] text-sage-600 hover:text-sage-700 transition-colors duration-mh-fast"
      >
        <ChevronDown size={12} strokeWidth={1.5} className={cn('transition-transform duration-mh-fast', expanded && 'rotate-180')} />
        {tt('rev.rms.why', 'Por quê')}
      </button>
      {expanded && (
        <div className="mt-3 pt-3 border-t border-bone-200">
          <DriverBars drivers={rec.drivers} />
          <p className="mt-3 mono-label">
            {tt('rev.rms.floor', 'piso')} {formatBRL(rec.floor_price)} · {tt('rev.rms.ceiling', 'teto')} {formatBRL(rec.ceiling_price)}
            {rec.stly_otb > 0 && ` · ${tt('rev.rms.ly', 'ano anterior')} ${rec.stly_otb}`}
          </p>
        </div>
      )}

      <div className="mt-4 pt-4 border-t border-bone-200 flex items-end justify-between gap-3">
        <div className="flex items-end gap-3 min-w-0">
          <div>
            <div className="mono-label">{tt('rev.rms.current', 'Atual')}</div>
            <div className="font-display text-lg leading-tight tabular-nums text-ink-400 line-through decoration-ink-200">
              {formatBRL(rec.current_price)}
            </div>
          </div>
          {up ? (
            <ArrowUpRight size={16} strokeWidth={1.5} className="text-sage-600 mb-1" />
          ) : (
            <ArrowDownRight size={16} strokeWidth={1.5} className="text-clay-500 mb-1" />
          )}
          <div>
            <div className="mono-label">{decidedPrice ? tt('rev.rms.applied', 'Aplicada') : tt('rev.rms.recommended', 'Recomendada')}</div>
            <div className="font-display text-[22px] leading-tight text-ink-700 tabular-nums">
              {formatBRL(decidedPrice ?? rec.recommended_price)}
            </div>
          </div>
        </div>
        {canManage && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button type="button" onClick={onReject} disabled={busy} className="cc-btn-ghost !px-2.5 !py-1.5 !text-xs" aria-label={tt('rev.rms.reject', 'Rejeitar')}>
              <X size={12} strokeWidth={1.5} />
            </button>
            <button type="button" onClick={onEdit} disabled={busy} className="cc-btn-ghost !px-3 !py-1.5 !text-xs">
              {tt('rev.rms.adjust', 'Ajustar')}
            </button>
            <button type="button" onClick={onApply} disabled={busy} className="cc-btn-secondary !px-3.5 !py-1.5 !text-xs">
              <Check size={12} strokeWidth={1.5} />
              {busy ? tt('rev.rms.applying', 'Aplicando…') : tt('rev.rms.apply', 'Aplicar')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
