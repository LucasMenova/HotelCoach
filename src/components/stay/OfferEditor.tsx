'use client'

/**
 * Formulário de oferta de upsell (criar / editar) — usado em /manager/upsell.
 * Persiste via upsell_offer_save (SECURITY DEFINER, owner/manager).
 */

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import { OFFER_ICON_CHOICES, StayIcon } from './icons'
import {
  CATEGORY_ICON, CATEGORY_LABEL, UNIT_LABEL, WINDOW_LABEL,
  type DisplayWindow, type PricingUnit, type UpsellCategory, type UpsellOffer,
} from '@/lib/stay/types'

export type OfferDraft = {
  id?: string
  category: UpsellCategory
  title: string
  description: string
  price: string
  pricing_unit: PricingUnit
  display_window: DisplayWindow
  show_days_before: string
  min_nights: string
  max_quantity: string
  max_per_stay: string
  requires_approval: boolean
  eligible_room_type_ids: string[]
  target_room_type_id: string
  spa_treatment_id: string
  icon: string
  terms: string
  active: boolean
  sort_order: string
  metadata: Record<string, unknown>
}

const CATEGORIES = Object.keys(CATEGORY_LABEL) as UpsellCategory[]
const UNITS = Object.keys(UNIT_LABEL) as PricingUnit[]
const WINDOWS = Object.keys(WINDOW_LABEL) as DisplayWindow[]

export function draftFrom(o: UpsellOffer | null): OfferDraft {
  if (!o) {
    return {
      category: 'extra', title: '', description: '', price: '', pricing_unit: 'per_stay', display_window: 'both',
      show_days_before: '7', min_nights: '1', max_quantity: '1', max_per_stay: '1', requires_approval: false,
      eligible_room_type_ids: [], target_room_type_id: '', spa_treatment_id: '', icon: 'Gift', terms: '',
      active: true, sort_order: '90', metadata: {},
    }
  }
  return {
    id: o.id, category: o.category, title: o.title, description: o.description ?? '', price: String(o.price),
    pricing_unit: o.pricing_unit, display_window: o.display_window, show_days_before: String(o.show_days_before),
    min_nights: String(o.min_nights), max_quantity: String(o.max_quantity), max_per_stay: String(o.max_per_stay),
    requires_approval: o.requires_approval, eligible_room_type_ids: o.eligible_room_type_ids ?? [],
    target_room_type_id: o.target_room_type_id ?? '', spa_treatment_id: o.spa_treatment_id ?? '', icon: o.icon,
    terms: o.terms ?? '', active: o.active, sort_order: String(o.sort_order), metadata: o.metadata ?? {},
  }
}

export function OfferEditor({
  open,
  initial,
  roomTypes,
  spaTreatments,
  onClose,
  onSave,
}: {
  open: boolean
  initial: OfferDraft
  roomTypes: { id: string; name: string }[]
  spaTreatments: { id: string; name: string; price: number }[]
  onClose: () => void
  onSave: (d: OfferDraft) => Promise<boolean>
}) {
  const { tt } = useTheme()
  const [d, setD] = useState<OfferDraft>(initial)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) setD(initial)
  }, [open, initial])

  const set = <K extends keyof OfferDraft>(k: K, v: OfferDraft[K]) => setD((s) => ({ ...s, [k]: v }))
  const meta = (k: string) => String((d.metadata as Record<string, unknown>)[k] ?? '')
  const setMeta = (k: string, v: string) => setD((s) => ({ ...s, metadata: { ...s.metadata, [k]: v } }))

  const save = async () => {
    setSaving(true)
    const ok = await onSave(d)
    setSaving(false)
    if (ok) onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={d.id ? tt('upsell.editor.edit', 'Editar oferta') : tt('upsell.editor.new', 'Nova oferta')}
      footer={
        <div className="flex items-center justify-between gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-500">
            <input type="checkbox" className="accent-[var(--color-brand)]" checked={d.active} onChange={(e) => set('active', e.target.checked)} />
            {tt('upsell.editor.active', 'Ativa no portal')}
          </label>
          <div className="flex gap-2">
            <button type="button" className="cc-btn-ghost" onClick={onClose}>
              {tt('common.cancel', 'Cancelar')}
            </button>
            <button type="button" className="cc-btn-primary" disabled={saving || !d.title.trim() || d.price === ''} onClick={save}>
              {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('upsell.editor.save', 'Salvar oferta')}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-[1fr_1.4fr]">
          <div>
            <label className="cc-label" htmlFor="of-cat">{tt('upsell.editor.category', 'Categoria')}</label>
            <select
              id="of-cat"
              className="input"
              value={d.category}
              onChange={(e) => {
                const c = e.target.value as UpsellCategory
                setD((s) => ({ ...s, category: c, icon: s.id ? s.icon : CATEGORY_ICON[c] }))
              }}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{tt(`upsell.cat.${c}`, CATEGORY_LABEL[c])}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="cc-label" htmlFor="of-title">{tt('upsell.editor.title', 'Título')} *</label>
            <input id="of-title" className="input" maxLength={80} value={d.title} onChange={(e) => set('title', e.target.value)} placeholder="Saída tardia até 16h" />
          </div>
        </div>

        <div>
          <label className="cc-label" htmlFor="of-desc">{tt('upsell.editor.description', 'Descrição para o hóspede')}</label>
          <textarea id="of-desc" className="input min-h-[64px]" maxLength={240} value={d.description} onChange={(e) => set('description', e.target.value)} />
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="cc-label" htmlFor="of-price">{tt('upsell.editor.price', 'Preço (R$)')} *</label>
            <input id="of-price" className="input font-mono" type="number" min={0} step="0.01" value={d.price} onChange={(e) => set('price', e.target.value)} />
          </div>
          <div>
            <label className="cc-label" htmlFor="of-unit">{tt('upsell.editor.unit', 'Cobrança')}</label>
            <select id="of-unit" className="input" value={d.pricing_unit} onChange={(e) => set('pricing_unit', e.target.value as PricingUnit)}>
              {UNITS.map((u) => (
                <option key={u} value={u}>{tt(`stay.unit.${u}`, UNIT_LABEL[u])}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="cc-label" htmlFor="of-window">{tt('upsell.editor.window', 'Janela de exibição')}</label>
            <select id="of-window" className="input" value={d.display_window} onChange={(e) => set('display_window', e.target.value as DisplayWindow)}>
              {WINDOWS.map((w) => (
                <option key={w} value={w}>{tt(`upsell.window.${w}`, WINDOW_LABEL[w])}</option>
              ))}
            </select>
          </div>
        </div>

        <fieldset className="grid gap-4 sm:grid-cols-4">
          <legend className="kicker mb-2">{tt('upsell.editor.rules', 'Regras')}</legend>
          <div>
            <label className="cc-label" htmlFor="of-days">{tt('upsell.editor.daysBefore', 'Dias antes')}</label>
            <input id="of-days" className="input font-mono" type="number" min={0} max={60} value={d.show_days_before} onChange={(e) => set('show_days_before', e.target.value)} />
          </div>
          <div>
            <label className="cc-label" htmlFor="of-minn">{tt('upsell.editor.minNights', 'Mín. noites')}</label>
            <input id="of-minn" className="input font-mono" type="number" min={1} value={d.min_nights} onChange={(e) => set('min_nights', e.target.value)} />
          </div>
          <div>
            <label className="cc-label" htmlFor="of-maxq">{tt('upsell.editor.maxQty', 'Qtd. máx.')}</label>
            <input id="of-maxq" className="input font-mono" type="number" min={1} max={20} value={d.max_quantity} onChange={(e) => set('max_quantity', e.target.value)} />
          </div>
          <div>
            <label className="cc-label" htmlFor="of-maxs">{tt('upsell.editor.maxPerStay', 'Por estadia')}</label>
            <input id="of-maxs" className="input font-mono" type="number" min={1} max={20} value={d.max_per_stay} onChange={(e) => set('max_per_stay', e.target.value)} />
          </div>
        </fieldset>

        <label className="flex cursor-pointer items-start gap-3 rounded-[14px] border border-bone-200 px-3.5 py-3">
          <input type="checkbox" className="mt-0.5 accent-[var(--color-brand)]" checked={d.requires_approval} onChange={(e) => set('requires_approval', e.target.checked)} />
          <span>
            <span className="block text-sm text-ink-700">{tt('upsell.editor.approval', 'Exige confirmação da equipe')}</span>
            <span className="block text-[11px] text-ink-400">
              {tt('upsell.editor.approvalHint', 'O pedido fica aguardando; o valor entra no folio só ao aprovar. Use para itens sujeitos a disponibilidade.')}
            </span>
          </span>
        </label>

        {roomTypes.length > 0 ? (
          <div>
            <p className="cc-label">{tt('upsell.editor.roomTypes', 'Acomodações elegíveis (vazio = todas)')}</p>
            <div className="flex flex-wrap gap-2">
              {roomTypes.map((rt) => {
                const on = d.eligible_room_type_ids.includes(rt.id)
                return (
                  <button
                    key={rt.id}
                    type="button"
                    onClick={() =>
                      set('eligible_room_type_ids', on ? d.eligible_room_type_ids.filter((x) => x !== rt.id) : [...d.eligible_room_type_ids, rt.id])
                    }
                    className={cn('rounded-full px-3 py-1.5 text-xs transition', on ? 'mh-nav-pill text-ink-700' : 'border border-bone-200 text-ink-400')}
                  >
                    {rt.name}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        {d.category === 'upgrade' ? (
          <div>
            <label className="cc-label" htmlFor="of-target">{tt('upsell.editor.target', 'Upgrade para')}</label>
            <select id="of-target" className="input" value={d.target_room_type_id} onChange={(e) => set('target_room_type_id', e.target.value)}>
              <option value="">—</option>
              {roomTypes.map((rt) => (
                <option key={rt.id} value={rt.id}>{rt.name}</option>
              ))}
            </select>
          </div>
        ) : null}

        {d.category === 'spa' ? (
          <div>
            <label className="cc-label" htmlFor="of-spa">{tt('upsell.editor.spa', 'Tratamento do spa (cria o agendamento ao confirmar)')}</label>
            <select id="of-spa" className="input" value={d.spa_treatment_id} onChange={(e) => set('spa_treatment_id', e.target.value)}>
              <option value="">—</option>
              {spaTreatments.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
        ) : null}

        {d.category === 'transfer' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="cc-label" htmlFor="of-pickup">{tt('upsell.editor.pickup', 'Aeroporto / ponto')}</label>
              <input id="of-pickup" className="input" value={meta('pickup')} onChange={(e) => setMeta('pickup', e.target.value)} placeholder="Aeroporto Internacional de Guarulhos (GRU)" />
            </div>
            <div>
              <label className="cc-label" htmlFor="of-vehicle">{tt('upsell.editor.vehicle', 'Categoria do veículo')}</label>
              <select id="of-vehicle" className="input" value={meta('vehicle_category') || 'executive'} onChange={(e) => setMeta('vehicle_category', e.target.value)}>
                {['standard', 'executive', 'suv', 'van', 'luxury'].map((v) => (
                  <option key={v} value={v}>{tt(`upsell.vehicle.${v}`, v)}</option>
                ))}
              </select>
            </div>
            <p className="mono-label sm:col-span-2">{tt('upsell.editor.transferHint', 'confirmado → pedido criado no Mobius Drive')}</p>
          </div>
        ) : null}

        <div>
          <p className="cc-label">{tt('upsell.editor.icon', 'Ícone')}</p>
          <div className="flex flex-wrap gap-1.5">
            {OFFER_ICON_CHOICES.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => set('icon', name)}
                aria-label={name}
                aria-pressed={d.icon === name}
                className={cn(
                  'flex h-9 w-9 items-center justify-center rounded-full transition',
                  d.icon === name ? 'mh-nav-pill text-sage-600' : 'text-ink-400 hover:text-ink-700',
                )}
              >
                <StayIcon name={name} size={16} />
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
          <div>
            <label className="cc-label" htmlFor="of-terms">{tt('upsell.editor.terms', 'Condições exibidas')}</label>
            <input id="of-terms" className="input" maxLength={240} value={d.terms} onChange={(e) => set('terms', e.target.value)} placeholder="Sujeito à disponibilidade." />
          </div>
          <div>
            <label className="cc-label" htmlFor="of-order">{tt('upsell.editor.order', 'Ordem')}</label>
            <input id="of-order" className="input font-mono" type="number" value={d.sort_order} onChange={(e) => set('sort_order', e.target.value)} />
          </div>
        </div>
      </div>
    </Modal>
  )
}
