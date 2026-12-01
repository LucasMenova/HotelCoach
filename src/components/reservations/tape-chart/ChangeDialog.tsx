'use client'

/**
 * Confirmação de alteração no mapa de reservas: troca de quarto/tipo,
 * mudança de datas, extensão/encurtamento. Também é o "Mover para…"
 * acessível sem mouse (campos editáveis).
 *
 * Cotação no servidor (tape_chart_quote_change, migration 124) a cada
 * alteração dos campos; confirmação via tape_chart_apply_change com
 * expected_total — se a tarifa mudou nesse meio-tempo o servidor recusa
 * (quote_changed) e a prévia é recarregada.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, BedDouble, CalendarRange, Info, Loader2, Receipt } from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { translateRpcError } from '@/lib/rpc-errors'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import {
  addDaysYmd, brl, diffDays, parseYmd,
  type ChangePlan, type ChangeRequest, type Grid, type GridItem,
} from './tape-utils'

type Props = {
  request: ChangeRequest | null
  grid: Grid
  onClose: () => void
  onApplied: (plan: ChangePlan) => void
}

function fmtDay(s: string): string {
  return parseYmd(s).toLocaleDateString(getBcpLocaleNow(), { weekday: 'short', day: '2-digit', month: 'short' })
}

export function ChangeDialog({ request, grid, onClose, onApplied }: Props) {
  const { t, tt } = useTheme()
  const [roomId, setRoomId] = useState<string>('')   // '' = sem quarto
  const [checkIn, setCheckIn] = useState('')
  const [checkOut, setCheckOut] = useState('')
  const [reprice, setReprice] = useState(false)
  const [override, setOverride] = useState(false)
  const [plan, setPlan] = useState<ChangePlan | null>(null)
  const [quoting, setQuoting] = useState(false)
  const [saving, setSaving] = useState(false)
  const seq = useRef(0)
  const confirmRef = useRef<HTMLButtonElement>(null)

  const item: GridItem | undefined = useMemo(
    () => (request ? grid.items.find(i => i.id === request.itemId) : undefined),
    [request, grid.items],
  )
  const inHouse = item?.status === 'checked_in'

  // Reinicia os campos a cada novo pedido (arrasto, menu, teclado).
  useEffect(() => {
    if (!request) return
    setRoomId(request.unassign ? '' : (request.roomId ?? item?.room_id ?? ''))
    setCheckIn(request.checkIn)
    setCheckOut(request.checkOut)
    setReprice(false)
    setOverride(false)
    setPlan(null)
  }, [request, item?.room_id])

  const payload = useMemo(() => {
    if (!request || !item) return null
    return {
      room_id: roomId || null,
      unassign: !roomId,
      room_type_id: roomId ? undefined : (request.roomTypeId ?? item.room_type_id),
      check_in: checkIn,
      check_out: checkOut,
      reprice,
      override_restrictions: override,
    }
  }, [request, item, roomId, checkIn, checkOut, reprice, override])

  const quote = useCallback(async () => {
    if (!request || !payload || !checkIn || !checkOut) return
    const my = ++seq.current
    setQuoting(true)
    try {
      const { data, error } = await supabase.rpc('tape_chart_quote_change', {
        p_item_id: request.itemId, p_payload: payload,
      })
      if (my !== seq.current) return
      if (error) { toast.error(translateRpcError(error, t)); setPlan(null); return }
      setPlan(data as ChangePlan)
    } finally {
      if (my === seq.current) setQuoting(false)
    }
  }, [request, payload, checkIn, checkOut, t])

  useEffect(() => {
    if (!request) return
    const h = window.setTimeout(() => { void quote() }, 180)
    return () => window.clearTimeout(h)
  }, [request, quote])

  // Foco no botão de confirmar quando a prévia fica pronta (Enter confirma).
  useEffect(() => {
    if (plan?.ok && !plan.changes.none) confirmRef.current?.focus()
  }, [plan])

  const apply = async () => {
    if (!request || !payload || !plan?.ok) return
    setSaving(true)
    try {
      const { data, error } = await supabase.rpc('tape_chart_apply_change', {
        p_item_id: request.itemId,
        p_payload: { ...payload, expected_total: plan.after.total },
      })
      if (error) { toast.error(translateRpcError(error, t)); return }
      const r = data as ChangePlan
      if (!r.ok) {
        if (r.error === 'quote_changed') {
          toast(tt('tape.quoteChanged', 'A tarifa mudou desde a prévia. Confira o novo valor.'))
          setPlan(r)
          return
        }
        toast.error(r.message ?? tt('tape.applyError', 'Não foi possível salvar. Tente de novo em um momento.'))
        setPlan(r)
        return
      }
      onApplied(r)
    } finally {
      setSaving(false)
    }
  }

  const roomsByType = useMemo(() => {
    return grid.room_types.map(rt => ({
      type: rt,
      rooms: grid.rooms.filter(r => r.room_type_id === rt.id),
    }))
  }, [grid.room_types, grid.rooms])

  // Ocupação local (só para rotular as opções; a regra é do servidor).
  const busyRooms = useMemo(() => {
    const busy = new Set<string>()
    if (!item || !checkIn || !checkOut) return busy
    grid.items.forEach(i => {
      if (i.id === item.id || !i.room_id || i.status === 'checked_out') return
      if (i.check_in < checkOut && i.check_out > checkIn) busy.add(i.room_id)
    })
    grid.blocks.forEach(b => {
      if (b.start_date < checkOut && b.end_date >= checkIn) busy.add(b.room_id)
    })
    return busy
  }, [grid.items, grid.blocks, item, checkIn, checkOut])

  const nights = checkIn && checkOut ? diffDays(checkIn, checkOut) : 0
  const hasOverridable = !!plan?.errors.some(e => e.overridable)
  const onlyOverridable = !!plan && plan.errors.length > 0 && plan.errors.every(e => e.overridable)
  const diff = plan?.diff ?? null

  const title = !item ? '' :
    plan?.changes.dates && !plan.changes.room ? tt('tape.changeDatesTitle', 'Alterar datas') :
    plan?.changes.room && !plan.changes.dates ? tt('tape.moveRoomTitle', 'Trocar de quarto') :
    tt('tape.moveTitle', 'Mover reserva')

  return (
    <Modal
      open={!!request && !!item}
      onClose={onClose}
      title={title}
      size="lg"
      footer={
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <p className="mono-label !text-[10px]">
            {tt('tape.confirmHint', 'Enter confirma · Esc cancela')}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="cc-btn-secondary" disabled={saving}>
              {t('common.cancel')}
            </button>
            <button
              ref={confirmRef}
              type="button"
              onClick={apply}
              disabled={!plan?.ok || plan.changes.none || quoting || saving}
              className="cc-btn-primary inline-flex items-center gap-2 disabled:opacity-50"
            >
              {saving && <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />}
              {tt('tape.confirm', 'Confirmar alteração')}
            </button>
          </div>
        </div>
      }
    >
      {item && (
        <div className="space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="kicker">{item.code}</p>
              <p className="font-display text-[20px] leading-tight text-ink-700 mt-1 truncate">{item.guest_name}</p>
              <p className="mono-label !text-[10.5px] mt-1">
                {item.adults} {item.adults === 1 ? tt('tape.adult', 'adulto') : tt('tape.adults', 'adultos')}
                {item.children > 0 && ` · ${item.children} ${item.children === 1 ? tt('tape.child', 'criança') : tt('tape.children', 'crianças')}`}
                {inHouse && ` · ${tt('tape.inHouse', 'hospedado')}`}
              </p>
            </div>
          </div>

          {/* Campos — também é o "Mover para…" sem mouse */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-1">
              <label className="cc-label" htmlFor="tape-room">{tt('tape.room', 'Quarto')}</label>
              <select
                id="tape-room"
                value={roomId}
                onChange={e => setRoomId(e.target.value)}
                className="cc-input !py-2 !text-sm w-full"
              >
                {!inHouse && <option value="">{tt('tape.unassigned', 'Sem quarto (não atribuída)')}</option>}
                {roomsByType.map(g => (
                  <optgroup key={g.type.id} label={g.type.name}>
                    {g.rooms.map(r => (
                      <option key={r.id} value={r.id}>
                        {r.number}
                        {busyRooms.has(r.id) ? ` · ${tt('tape.busy', 'ocupado')}` : ''}
                        {r.status === 'maintenance' || r.status === 'out_of_order' ? ` · ${tt('tape.ooo', 'fora de serviço')}` : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div>
              <label className="cc-label" htmlFor="tape-ci">{tt('tape.checkIn', 'Chegada')}</label>
              <input
                id="tape-ci" type="date" value={checkIn} disabled={inHouse}
                onChange={e => {
                  const v = e.target.value
                  if (!v) return
                  // Mantém as noites ao mover a chegada.
                  setCheckOut(addDaysYmd(v, Math.max(nights, 1)))
                  setCheckIn(v)
                }}
                className="cc-input !py-2 !text-sm w-full disabled:opacity-60"
              />
            </div>
            <div>
              <label className="cc-label" htmlFor="tape-co">{tt('tape.checkOut', 'Saída')}</label>
              <input
                id="tape-co" type="date" value={checkOut} min={addDaysYmd(checkIn || item.check_in, 1)}
                onChange={e => e.target.value && setCheckOut(e.target.value)}
                className="cc-input !py-2 !text-sm w-full"
              />
            </div>
          </div>

          {/* Antes → depois */}
          {plan && (
            <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
              <Side
                label={tt('tape.before', 'Antes')}
                room={plan.before.room_number} type={plan.before.room_type_name}
                ci={plan.before.check_in} co={plan.before.check_out} nights={plan.before.nights}
                total={plan.before.total} confidential={plan.reservation.confidential}
              />
              <div className="flex items-center text-ink-300"><ArrowRight size={18} strokeWidth={1.5} /></div>
              <Side
                label={tt('tape.after', 'Depois')} highlight
                room={plan.after.room_number} type={plan.after.room_type_name}
                ci={plan.after.check_in} co={plan.after.check_out} nights={plan.after.nights}
                total={plan.after.total} confidential={plan.reservation.confidential}
              />
            </div>
          )}

          {/* Diferença de valor */}
          {plan && !plan.reservation.confidential && (
            <div className="rounded-[16px] glass-subtle p-4">
              <div className="flex items-baseline justify-between gap-3 flex-wrap">
                <span className="kicker inline-flex items-center gap-1.5">
                  <Receipt size={12} strokeWidth={1.5} /> {tt('tape.diff', 'Diferença')}
                </span>
                <span className={cn(
                  'font-display text-[26px] tabular-nums leading-none',
                  diff != null && diff > 0.004 ? 'text-clay-600' : diff != null && diff < -0.004 ? 'text-sage-600' : 'text-ink-700',
                )}>
                  {diff == null ? '—' : `${diff > 0.004 ? '+' : ''}${brl(diff)}`}
                </span>
              </div>
              {plan.reservation.total_after != null && (
                <p className="mono-label !text-[10.5px] mt-1.5">
                  {tt('tape.newResTotal', 'Novo total da reserva')} · {brl(plan.reservation.total_after)}
                </p>
              )}
              {plan.after.nightly.length > 0 && (plan.changes.dates || plan.changes.type) && (
                <div className="mt-3 flex flex-wrap gap-1.5" aria-label={tt('tape.nightly', 'Diárias')}>
                  {plan.after.nightly.map(n => (
                    <span
                      key={n.date}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-mono tabular-nums border',
                        n.kept ? 'border-bone-300 text-ink-500' : 'border-clay-300 text-clay-700 bg-clay-50 dark:bg-clay-900/30 dark:text-clay-200',
                      )}
                      title={n.kept ? tt('tape.kept', 'Preço mantido') : tt('tape.newRate', 'Tarifa do dia')}
                    >
                      {parseYmd(n.date).toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })}
                      <span>{brl(n.price)}</span>
                    </span>
                  ))}
                </div>
              )}
              {plan.can_reprice && (
                <label className="mt-3 flex items-start gap-2 text-[12.5px] text-ink-600 cursor-pointer">
                  <input type="checkbox" checked={reprice} onChange={e => setReprice(e.target.checked)} className="mt-0.5 accent-clay-500" />
                  <span>
                    {plan.changes.type && !plan.changes.dates
                      ? tt('tape.repriceType', 'Cobrar a tarifa do novo tipo (sem marcar, é upgrade de cortesia)')
                      : tt('tape.reprice', 'Recalcular todas as noites pela tarifa atual')}
                    {plan.reprice_total != null && !reprice && (
                      <span className="mono-label !text-[10px] ml-1.5">· {brl(plan.reprice_total)}</span>
                    )}
                  </span>
                </label>
              )}
            </div>
          )}

          {plan && (plan.folio.post_nights > 0 || plan.folio.void_nights > 0) && (
            <p className="flex items-start gap-2 text-[12.5px] text-ink-600">
              <Info size={14} strokeWidth={1.5} className="mt-0.5 shrink-0 text-sage-600" />
              {plan.folio.post_nights > 0
                ? `${plan.folio.post_nights} ${plan.folio.post_nights === 1 ? tt('tape.nightPosted', 'diária entra no folio') : tt('tape.nightsPosted', 'diárias entram no folio')}.`
                : `${plan.folio.void_nights} ${plan.folio.void_nights === 1 ? tt('tape.nightVoided', 'diária será estornada no folio') : tt('tape.nightsVoided', 'diárias serão estornadas no folio')}.`}
            </p>
          )}

          {/* Erros e avisos */}
          {plan && plan.errors.length > 0 && (
            <div role="alert" className="rounded-[14px] bg-status-alert-soft border border-status-alert-border text-status-alert-text p-3.5 space-y-1">
              {plan.errors.map((e, i) => (
                <p key={i} className="text-[12.5px] flex items-start gap-2">
                  <AlertTriangle size={13} strokeWidth={1.5} className="mt-0.5 shrink-0" /> {e.message}
                </p>
              ))}
              {hasOverridable && onlyOverridable && grid.can_override && (
                <label className="mt-2 flex items-center gap-2 text-[12.5px] cursor-pointer">
                  <input type="checkbox" checked={override} onChange={e => setOverride(e.target.checked)} className="accent-clay-500" />
                  {tt('tape.override', 'Passar por cima das restrições de venda (gerente)')}
                </label>
              )}
            </div>
          )}
          {plan && plan.warnings.length > 0 && (
            <div className="rounded-[14px] bg-status-attention-soft border border-status-attention-border text-status-attention-text p-3.5 space-y-1">
              {plan.warnings.map((w, i) => (
                <p key={i} className="text-[12.5px]">{w.message}</p>
              ))}
            </div>
          )}

          {quoting && !plan && (
            <div className="space-y-2" aria-busy="true">
              <div className="h-16 rounded-[16px] skeleton-shimmer bg-bone-200" />
              <div className="h-10 rounded-[16px] skeleton-shimmer bg-bone-200" />
            </div>
          )}
          <p className="sr-only" aria-live="polite">
            {plan ? (plan.ok ? tt('tape.quoteReady', 'Prévia pronta') : plan.message ?? '') : ''}
          </p>
        </div>
      )}
    </Modal>
  )
}

function Side({ label, room, type, ci, co, nights, total, confidential, highlight }: {
  label: string; room: string | null; type: string; ci: string; co: string; nights: number
  total: number | null; confidential: boolean; highlight?: boolean
}) {
  const { tt } = useTheme()
  return (
    <div className={cn('rounded-[16px] p-3.5', highlight ? 'glass liquid-edge' : 'glass-subtle')}>
      <p className="mono-label !text-[10px]">{label}</p>
      <p className="mt-1.5 text-[13px] text-ink-700 flex items-center gap-1.5">
        <BedDouble size={13} strokeWidth={1.5} className="text-ink-400" />
        <span className="font-mono tabular-nums">{room ?? tt('tape.noRoom', 'sem quarto')}</span>
        <span className="text-ink-400 truncate">· {type}</span>
      </p>
      <p className="mt-1 text-[12.5px] text-ink-600 flex items-center gap-1.5">
        <CalendarRange size={13} strokeWidth={1.5} className="text-ink-400" />
        {fmtDay(ci)} → {fmtDay(co)}
      </p>
      <p className="mt-1 mono-label !text-[10.5px]">
        {nights} {nights === 1 ? tt('tape.night', 'noite') : tt('tape.nights', 'noites')}
        {!confidential && total != null && ` · ${brl(total)}`}
      </p>
    </div>
  )
}
