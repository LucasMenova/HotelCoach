'use client'

/**
 * Códigos promocionais — CRUD por hotel.
 *
 * Promo code é validado em apply_promo_code() — checa:
 *   · datas (valid_from / valid_to)
 *   · limite de uso (max_uses)
 *   · valor mínimo (min_total_amount)
 *   · noites mínimas (min_nights)
 *   · canais permitidos (applicable_channels)
 *   · planos permitidos (applicable_rate_plan_ids)
 *
 * Lista usa RPC list_promo_codes_with_stats que devolve current_uses
 * e total_revenue_impact.
 *
 * Sprint 12 · Mobius Hotel liquid glass
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2, Edit2, Save, X, Tag, Calendar, Hash, TrendingDown } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { promoCodeMapper, ratePlanMapper } from '@/lib/db-mappers'
import type { PromoCode, RatePlan } from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'

type FormState = {
  code: string
  name: string
  description: string
  discountType: 'percent' | 'fixed'
  discountValue: string
  validFrom: string
  validTo: string
  maxUses: string
  minTotalAmount: string
  minNights: string
  applicableRatePlanIds: string[]
  applicableChannels: string[]
}

const emptyForm: FormState = {
  code: '', name: '', description: '',
  discountType: 'percent', discountValue: '10',
  validFrom: '', validTo: '',
  maxUses: '', minTotalAmount: '', minNights: '',
  applicableRatePlanIds: [],
  applicableChannels: [],
}

const CHANNEL_OPTS: { value: string; label: string }[] = [
  { value: 'direct', label: 'Direto' },
  { value: 'booking_com', label: 'Booking.com' },
  { value: 'expedia', label: 'Expedia' },
  { value: 'airbnb', label: 'Airbnb' },
  { value: 'walk_in', label: 'Walk-in' },
  { value: 'phone', label: 'Telefone' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'email', label: 'E-mail' },
]

type PromoWithStats = PromoCode & {
  totalRevenueImpact: number
}

export default function PromoCodesPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [codes, setCodes] = useState<PromoWithStats[]>([])
  const [ratePlans, setRatePlans] = useState<RatePlan[]>([])
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const [codesRes, plansRes, statsRes] = await Promise.all([
      supabase.from('promo_codes').select('*').eq('property_id', propertyId).order('created_at', { ascending: false }),
      supabase.from('rate_plans').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
      supabase.rpc('list_promo_codes_with_stats', { p_property_id: propertyId }),
    ])
    if (codesRes.error) toast.error(codesRes.error.message)
    const stats = (statsRes.data as Array<{ id: string; total_revenue_impact: number }>) ?? []
    const statsMap = new Map(stats.map(s => [s.id, s.total_revenue_impact]))
    setCodes((codesRes.data ?? []).map(r => {
      const c = promoCodeMapper.fromDb(r)
      return { ...c, totalRevenueImpact: statsMap.get(c.id) ?? 0 }
    }))
    setRatePlans((plansRes.data ?? []).map(ratePlanMapper.fromDb))
    setLoading(false)
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const startCreate = () => {
    setEditingId(null)
    setForm(emptyForm)
    setShowForm(true)
  }

  const startEdit = (c: PromoCode) => {
    setEditingId(c.id)
    setForm({
      code: c.code,
      name: c.name,
      description: c.description ?? '',
      discountType: c.discountType,
      discountValue: String(c.discountValue),
      validFrom: c.validFrom ? c.validFrom.toISOString().slice(0, 10) : '',
      validTo: c.validTo ? c.validTo.toISOString().slice(0, 10) : '',
      maxUses: c.maxUses ? String(c.maxUses) : '',
      minTotalAmount: c.minTotalAmount ? String(c.minTotalAmount) : '',
      minNights: c.minNights ? String(c.minNights) : '',
      applicableRatePlanIds: c.applicableRatePlanIds ?? [],
      applicableChannels: c.applicableChannels ?? [],
    })
    setShowForm(true)
  }

  const cancel = () => {
    setShowForm(false)
    setEditingId(null)
    setForm(emptyForm)
  }

  const togglePlan = (id: string) => {
    setForm(f => ({
      ...f,
      applicableRatePlanIds: f.applicableRatePlanIds.includes(id)
        ? f.applicableRatePlanIds.filter(x => x !== id)
        : [...f.applicableRatePlanIds, id],
    }))
  }

  const toggleChannel = (ch: string) => {
    setForm(f => ({
      ...f,
      applicableChannels: f.applicableChannels.includes(ch)
        ? f.applicableChannels.filter(x => x !== ch)
        : [...f.applicableChannels, ch],
    }))
  }

  const save = async () => {
    if (!propertyId) return
    if (!form.code.trim() || !form.name.trim()) {
      toast.error('Código e nome são obrigatórios')
      return
    }
    const dv = parseFloat(form.discountValue)
    if (isNaN(dv) || dv <= 0) {
      toast.error('Valor de desconto inválido')
      return
    }
    setBusy(true)

    const payload = {
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      description: form.description.trim() || null,
      discount_type: form.discountType,
      discount_value: dv,
      valid_from: form.validFrom || null,
      valid_to: form.validTo || null,
      max_uses: form.maxUses ? parseInt(form.maxUses) : null,
      min_total_amount: form.minTotalAmount ? parseFloat(form.minTotalAmount) : null,
      min_nights: form.minNights ? parseInt(form.minNights) : null,
      applicable_rate_plan_ids: form.applicableRatePlanIds.length ? form.applicableRatePlanIds : null,
      applicable_channels: form.applicableChannels.length ? form.applicableChannels : null,
    }

    if (editingId) {
      const { error } = await supabase.from('promo_codes').update(payload).eq('id', editingId)
      if (error) { toast.error(error.message); setBusy(false); return }
      toast.success('Código atualizado')
    } else {
      const id = `promo_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
      const { error } = await supabase
        .from('promo_codes')
        .insert({ ...payload, id, property_id: propertyId, current_uses: 0, active: true })
      if (error) { toast.error(error.message); setBusy(false); return }
      toast.success('Código criado')
    }

    cancel()
    setBusy(false)
    load()
  }

  const remove = async (id: string) => {
    if (!confirm('Remover este código? Reservas que já aplicaram mantêm o desconto.')) return
    const { error } = await supabase.from('promo_codes').delete().eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Código removido')
    load()
  }

  const toggleActive = async (c: PromoCode) => {
    const { error } = await supabase
      .from('promo_codes')
      .update({ active: !c.active })
      .eq('id', c.id)
    if (error) { toast.error(error.message); return }
    load()
  }

  const formatDiscount = (c: PromoCode): string =>
    c.discountType === 'percent' ? `${c.discountValue}%` : `R$ ${c.discountValue.toFixed(2)}`

  return (
    <div className="page-enter min-h-screen">
      <Header title="Códigos promocionais" />
      <div className="mx-auto max-w-5xl px-5 md:px-10 py-8 space-y-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <Reveal className="min-w-0 max-w-2xl">
            <p className="kicker mb-3">Configurações · comercial</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">Códigos promocionais</h1>
            <p className="mt-2 text-sm text-ink-400">Descontos para campanhas, parceiros e canais específicos.</p>
            <p className="mono-label mt-3">
              {codes.length} {codes.length === 1 ? 'código' : 'códigos'} · {codes.filter(c => c.active).length} ativos
            </p>
          </Reveal>
          <button
            onClick={startCreate}
            className="cc-btn-primary !py-2"
          >
            <Plus size={16} strokeWidth={1.5} />
            Novo código
          </button>
        </div>

        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 md:p-7 space-y-5 animate-slide-up">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-[26px] leading-tight text-ink-700">
                {editingId ? 'Editar código' : 'Novo código'}
              </h3>
              <button onClick={cancel} aria-label="Fechar" className="inline-flex items-center justify-center w-9 h-9 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/[0.06] dark:hover:bg-bone-100/10 transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <FormField label="Código (o que o hóspede digita)" hint="Será convertido pra maiúsculas">
                <input
                  value={form.code}
                  onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })}
                  className="input font-mono"
                  placeholder="VERAO20"
                />
              </FormField>
              <FormField label="Nome interno">
                <input
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  className="input"
                  placeholder="Promoção verão 2026"
                />
              </FormField>
            </div>

            <FormField label="Descrição (opcional)">
              <textarea
                value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
                className="input min-h-[60px]"
              />
            </FormField>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <FormField label="Tipo de desconto">
                <select
                  value={form.discountType}
                  onChange={e => setForm({ ...form, discountType: e.target.value as 'percent' | 'fixed' })}
                  className="input"
                >
                  <option value="percent">Percentual (%)</option>
                  <option value="fixed">Valor fixo (R$)</option>
                </select>
              </FormField>
              <FormField label={form.discountType === 'percent' ? 'Desconto (%)' : 'Desconto (R$)'}>
                <input
                  type="number" min="0" step="0.01"
                  value={form.discountValue}
                  onChange={e => setForm({ ...form, discountValue: e.target.value })}
                  className="input"
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <FormField label="Válido a partir de">
                <input
                  type="date"
                  value={form.validFrom}
                  onChange={e => setForm({ ...form, validFrom: e.target.value })}
                  className="input"
                />
              </FormField>
              <FormField label="Válido até">
                <input
                  type="date"
                  value={form.validTo}
                  onChange={e => setForm({ ...form, validTo: e.target.value })}
                  className="input"
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <FormField label="Limite de usos (opcional)">
                <input
                  type="number" min="1"
                  value={form.maxUses}
                  onChange={e => setForm({ ...form, maxUses: e.target.value })}
                  className="input"
                  placeholder="Sem limite"
                />
              </FormField>
              <FormField label="Valor mínimo (R$)">
                <input
                  type="number" min="0" step="0.01"
                  value={form.minTotalAmount}
                  onChange={e => setForm({ ...form, minTotalAmount: e.target.value })}
                  className="input"
                  placeholder="0"
                />
              </FormField>
              <FormField label="Noites mínimas">
                <input
                  type="number" min="1"
                  value={form.minNights}
                  onChange={e => setForm({ ...form, minNights: e.target.value })}
                  className="input"
                  placeholder="1"
                />
              </FormField>
            </div>

            <div className="space-y-2 pt-3 border-t border-bone-200">
              <label className="cc-label">
                Canais permitidos
                <span className="ml-2 normal-case tracking-normal font-sans text-ink-300">(vazio = todos)</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {CHANNEL_OPTS.map(ch => {
                  const checked = form.applicableChannels.includes(ch.value)
                  return (
                    <button
                      key={ch.value}
                      type="button"
                      onClick={() => toggleChannel(ch.value)}
                      className={cn(
                        'px-3 py-1 rounded-full text-xs border transition-colors duration-mh-fast ease-mh',
                        checked
                          ? 'bg-sage-500 border-sage-500 text-bone-50'
                          : 'border-bone-300 text-ink-500 hover:border-sage-300 hover:text-ink-700',
                      )}
                    >
                      {ch.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {ratePlans.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-bone-200">
                <label className="cc-label">
                  Tarifas elegíveis
                  <span className="ml-2 normal-case tracking-normal font-sans text-ink-300">(vazio = todas)</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  {ratePlans.map(rp => {
                    const checked = form.applicableRatePlanIds.includes(rp.id)
                    return (
                      <button
                        key={rp.id}
                        type="button"
                        onClick={() => togglePlan(rp.id)}
                        className={cn(
                          'px-3 py-1 rounded-full text-xs border transition-colors duration-mh-fast ease-mh',
                          checked
                            ? 'bg-sage-500 border-sage-500 text-bone-50'
                            : 'border-bone-300 text-ink-500 hover:border-sage-300 hover:text-ink-700',
                        )}
                      >
                        {rp.name}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-bone-200">
              <button onClick={cancel} className="cc-btn-ghost">
                Cancelar
              </button>
              <button
                onClick={save}
                disabled={busy}
                className="cc-btn-primary"
              >
                <Save size={14} strokeWidth={1.5} />
                {busy ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="space-y-3" aria-busy="true" aria-live="polite">
            {[0, 1, 2].map(i => (
              <div key={i} className="h-28 rounded-[20px] skeleton-shimmer bg-bone-200/50 dark:bg-bone-100/10" />
            ))}
            <span className="sr-only">Carregando</span>
          </div>
        ) : codes.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Tag size={24} strokeWidth={1.5} />}
              title="Nenhum código configurado."
              description="Crie códigos para campanhas, parceiros e canais específicos."
              meta="códigos · 0"
              action={
                <button onClick={startCreate} className="cc-btn-secondary">
                  <Plus size={14} strokeWidth={1.5} /> Novo código
                </button>
              }
            />
          </div>
        ) : (
          <div className="space-y-3">
            {codes.map(c => {
              const exhausted = c.maxUses != null && c.currentUses >= c.maxUses
              const expired = c.validTo ? c.validTo < new Date() : false
              return (
                <div key={c.id} className={cn(
                  'card-luxury p-5',
                  !c.active && 'opacity-60',
                )}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="font-mono text-sm font-medium tracking-[0.12em] bg-sage-50 border border-sage-200 text-sage-700 px-2.5 py-0.5 rounded-full">
                          {c.code}
                        </span>
                        <h3 className="font-display text-xl leading-tight text-ink-700">{c.name}</h3>
                        <span className="text-xs font-mono tabular-nums bg-clay-50 border border-clay-200 text-clay-600 px-2 py-0.5 rounded-full">
                          -{formatDiscount(c)}
                        </span>
                        {!c.active && (
                          <span className="text-[10px] font-mono uppercase tracking-[0.08em] text-ink-400 bg-bone-100 border border-bone-200 px-2 py-0.5 rounded-full">
                            Pausado
                          </span>
                        )}
                        {exhausted && c.active && (
                          <span className="text-[10px] font-mono uppercase tracking-[0.08em] text-status-alert-text bg-status-alert-soft border border-status-alert-border px-2 py-0.5 rounded-full">
                            Esgotado
                          </span>
                        )}
                        {expired && c.active && (
                          <span className="text-[10px] font-mono uppercase tracking-[0.08em] text-status-alert-text bg-status-alert-soft border border-status-alert-border px-2 py-0.5 rounded-full">
                            Expirado
                          </span>
                        )}
                      </div>
                      {c.description && (
                        <p className="text-sm text-ink-500 mb-2">{c.description}</p>
                      )}
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs mt-4 pt-4 border-t border-bone-200">
                        <Stat icon={Hash} label="Usos" value={c.maxUses ? `${c.currentUses}/${c.maxUses}` : `${c.currentUses}`} />
                        <Stat icon={TrendingDown} label="Desconto total" value={`R$ ${c.totalRevenueImpact.toFixed(2)}`} />
                        {c.validTo && (
                          <Stat icon={Calendar} label="Até" value={c.validTo.toLocaleDateString(getBcpLocaleNow())} />
                        )}
                        {c.minNights && (
                          <Stat icon={Tag} label="Min noites" value={String(c.minNights)} />
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <button
                        onClick={() => toggleActive(c)}
                        className={cn(
                          'rounded-full text-xs font-medium px-3 py-1.5 border transition-colors duration-mh-fast',
                          c.active
                            ? 'border-bone-300 text-ink-500 hover:border-clay-300 hover:text-clay-600'
                            : 'border-sage-200 bg-sage-50 text-sage-700 hover:border-sage-400',
                        )}
                        title={c.active ? 'Pausar' : 'Ativar'}
                      >
                        {c.active ? 'Pausar' : 'Ativar'}
                      </button>
                      <button onClick={() => startEdit(c)}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/[0.06] dark:hover:bg-bone-100/10 transition-colors duration-mh-fast">
                        <Edit2 size={14} strokeWidth={1.5} /><span className="sr-only">Editar</span>
                      </button>
                      <button onClick={() => remove(c.id)}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-full text-ink-400 hover:text-status-alert hover:bg-status-alert/10 transition-colors duration-mh-fast">
                        <Trash2 size={14} strokeWidth={1.5} /><span className="sr-only">Remover</span>
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function FormField({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="cc-label">{label}</label>
      {children}
      {hint && <p className="text-[11px] text-ink-400 mt-1.5">{hint}</p>}
    </div>
  )
}

function Stat({ icon: Icon, label, value }: { icon: typeof Hash; label: string; value: string }) {
  return (
    <div>
      <div className="mono-label inline-flex items-center gap-1">
        <Icon size={10} strokeWidth={1.5} />
        {label}
      </div>
      <div className="font-display text-lg leading-tight tabular-nums mt-0.5 text-ink-700">{value}</div>
    </div>
  )
}
