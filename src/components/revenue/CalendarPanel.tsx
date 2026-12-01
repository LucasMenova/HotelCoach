'use client'

/**
 * Calendário de demanda: feriados nacionais (calculados, inclusive Carnaval,
 * Páscoa e Corpus Christi) e eventos/temporadas do hotel, com o impacto
 * que o RMS considera.
 */
import { useCallback, useState } from 'react'
import { CalendarDays, Pencil, Plus, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { useTheme } from '@/contexts/ThemeContext'
import { EmptyState } from '@/components/shared/EmptyState'
import { Modal } from '@/components/shared/Modal'
import { useConfirm } from '@/components/shared/ConfirmDialog'
import type { RevEvent } from '@/lib/revenue/types'
import { Field, Pill, SkeletonBlock, formatDay, formatPct, rpcErrorLabel, todayYmd } from './ui'

const KIND_LABEL: Record<RevEvent['kind'], string> = {
  feriado_nacional: 'Feriado nacional',
  feriado_estadual: 'Feriado estadual',
  feriado_municipal: 'Feriado municipal',
  evento: 'Evento',
  alta_temporada: 'Alta temporada',
  baixa_temporada: 'Baixa temporada',
}

type EventForm = { id?: string; name: string; kind: RevEvent['kind']; date_start: string; date_end: string; impact_pct: string; city: string; notes: string }

export function CalendarPanel({ propertyId, canManage }: { propertyId: string; canManage: boolean }) {
  const { tt } = useTheme()
  const { confirm, ConfirmHost } = useConfirm()
  const [loading, setLoading] = useState(true)
  const [events, setEvents] = useState<RevEvent[]>([])
  const [form, setForm] = useState<EventForm | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('rev_events_list', { p_property_id: propertyId, p_from: todayYmd(), p_to: todayYmd(180) })
      if (!error) setEvents(((data as { events?: RevEvent[] })?.events) ?? [])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const save = async () => {
    if (!form) return
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('rev_event_save', {
        p_property_id: propertyId,
        p_event: { ...form, impact_pct: Number(form.impact_pct.replace(',', '.')) },
      })
      const r = data as { ok?: boolean; error?: string } | null
      if (error || !r?.ok) {
        toast.error(rpcErrorLabel(error?.message ?? r?.error))
        return
      }
      toast.success(tt('rev.cal.saved', 'Evento salvo. Gere as recomendações de novo para refletir.'))
      setForm(null)
      await load()
    } finally {
      setBusy(false)
    }
  }

  const remove = async (e: RevEvent) => {
    const ok = await confirm({ title: tt('rev.cal.deleteTitle', 'Excluir evento?'), description: e.name, variant: 'danger', confirmLabel: tt('common.delete', 'Excluir') })
    if (!ok) return
    const { data, error } = await supabase.rpc('rev_event_delete', { p_property_id: propertyId, p_id: e.id })
    if (error || !(data as { ok?: boolean })?.ok) {
      toast.error(rpcErrorLabel(error?.message))
      return
    }
    await load()
  }

  return (
    <div className="space-y-6">
      <ConfirmHost />
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm text-ink-400 max-w-xl">
          {tt('rev.cal.help', 'O impacto entra como sinal nas recomendações (70% do valor, ajustado pela estratégia). Feriados nacionais são calculados para este ano e o próximo.')}
        </p>
        {canManage && (
          <button
            type="button"
            className="cc-btn-secondary !py-2"
            onClick={() => setForm({ name: '', kind: 'evento', date_start: todayYmd(7), date_end: todayYmd(7), impact_pct: '10', city: '', notes: '' })}
          >
            <Plus size={14} strokeWidth={1.5} /> {tt('rev.cal.add', 'Novo evento')}
          </button>
        )}
      </div>

      {loading ? (
        <SkeletonBlock className="h-64" />
      ) : events.length === 0 ? (
        <div className="card-luxury">
          <EmptyState icon={<CalendarDays size={24} strokeWidth={1.5} />} title={tt('rev.cal.empty', 'Nenhum evento nos próximos 180 dias.')} meta="calendário · 0" />
        </div>
      ) : (
        <ul className="space-y-2">
          {events.map((e) => (
            <li key={e.id} className="card-luxury px-4 py-3 flex items-center gap-4">
              <div className="w-24 shrink-0 font-mono text-[12px] tabular-nums text-ink-600">
                {formatDay(e.date_start, false)}
                {e.date_end !== e.date_start && <span className="text-ink-400"> → {formatDay(e.date_end, false)}</span>}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] text-ink-700 truncate">{e.name}</p>
                <p className="text-[11px] text-ink-400 truncate">
                  {KIND_LABEL[e.kind]}{e.city ? ` · ${e.city}` : ''}{e.notes ? ` · ${e.notes}` : ''}
                </p>
              </div>
              <Pill tone={e.impact_pct >= 0 ? 'up' : 'down'}>{formatPct(e.impact_pct, 0, true)}</Pill>
              <Pill tone={e.scope === 'nacional' ? 'neutral' : 'brand'}>{e.scope === 'nacional' ? tt('rev.cal.national', 'nacional') : tt('rev.cal.hotel', 'hotel')}</Pill>
              {canManage && e.scope === 'hotel' && (
                <div className="flex gap-1">
                  <button
                    type="button"
                    className="cc-btn-ghost !px-2 !py-1"
                    aria-label={tt('common.edit', 'Editar')}
                    onClick={() => setForm({ id: e.id, name: e.name, kind: e.kind, date_start: e.date_start, date_end: e.date_end, impact_pct: String(e.impact_pct), city: e.city ?? '', notes: e.notes ?? '' })}
                  >
                    <Pencil size={12} strokeWidth={1.5} />
                  </button>
                  <button type="button" className="cc-btn-ghost !px-2 !py-1" aria-label={tt('common.delete', 'Excluir')} onClick={() => remove(e)}>
                    <Trash2 size={12} strokeWidth={1.5} />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? tt('rev.cal.edit', 'Editar evento') : tt('rev.cal.add', 'Novo evento')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setForm(null)}>{tt('common.cancel', 'Cancelar')}</button>
            <button type="button" className="cc-btn-primary" onClick={save} disabled={busy || !form?.name.trim()}>{tt('common.save', 'Salvar')}</button>
          </div>
        }
      >
        {form && (
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Field label={tt('rev.cal.name', 'Nome')}>
                <input className="cc-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus placeholder="Congresso no centro de convenções" />
              </Field>
            </div>
            <Field label={tt('rev.cal.kind', 'Tipo')}>
              <select className="cc-input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as RevEvent['kind'] })}>
                {(['evento', 'alta_temporada', 'baixa_temporada', 'feriado_estadual', 'feriado_municipal'] as const).map((k) => (
                  <option key={k} value={k}>{KIND_LABEL[k]}</option>
                ))}
              </select>
            </Field>
            <Field label={tt('rev.cal.impact', 'Impacto (%)')} hint={tt('rev.cal.impactHint', 'Negativo para baixa demanda. -40 a 80.')}>
              <input className="cc-input font-mono" inputMode="decimal" value={form.impact_pct} onChange={(e) => setForm({ ...form, impact_pct: e.target.value })} />
            </Field>
            <Field label={tt('rev.cal.start', 'Início')}>
              <input type="date" className="cc-input font-mono" value={form.date_start} onChange={(e) => setForm({ ...form, date_start: e.target.value, date_end: form.date_end < e.target.value ? e.target.value : form.date_end })} />
            </Field>
            <Field label={tt('rev.cal.end', 'Fim')}>
              <input type="date" className="cc-input font-mono" value={form.date_end} min={form.date_start} onChange={(e) => setForm({ ...form, date_end: e.target.value })} />
            </Field>
            <Field label={tt('rev.cal.city', 'Cidade')}>
              <input className="cc-input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
            </Field>
            <Field label={tt('rev.cal.notes', 'Observações')}>
              <input className="cc-input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  )
}
