'use client'

/**
 * Pacotes multi-noite — CRUD por hotel.
 *
 * Pacote aplica desconto automático quando reserva atende critérios
 * (min_nights, datas válidas, plano elegível). Tipos de desconto:
 *   · percent: % do total
 *   · fixed: valor fixo em R$
 *   · free_nights: "fique 5, pague 4" (N noites grátis)
 *
 * Sprint 12 · Mobius Hotel liquid glass
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2, Edit2, Save, X, Coffee, Car, Clock, Check, Package } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { packageDealMapper, ratePlanMapper } from '@/lib/db-mappers'
import type { PackageDeal, RatePlan } from '@/lib/types'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import Link from 'next/link'
import { useConfirm } from '@/components/shared/ConfirmDialog'

type Eligible = {
  reservation_id: string
  confirmation_code: string
  status: string
  check_in_date: string
  check_out_date: string
  nights: number
  total_amount: number
  guest_name: string | null
  package_id: string
  package_name: string
  package_code: string
  discount: number
}

function formatBRL(n: number): string {
  return Number(n || 0).toLocaleString(getBcpLocaleNow(), { style: 'currency', currency: 'BRL' })
}

type FormState = {
  code: string
  name: string
  description: string
  minNights: string
  maxNights: string
  discountType: 'percent' | 'fixed' | 'free_nights'
  discountValue: string
  includesBreakfast: boolean
  includesParking: boolean
  includesLateCheckout: boolean
  validFrom: string
  validTo: string
  applicableRatePlanIds: string[]
  autoApply: boolean
}

const emptyForm: FormState = {
  code: '', name: '', description: '',
  minNights: '3', maxNights: '',
  discountType: 'percent', discountValue: '10',
  includesBreakfast: false, includesParking: false, includesLateCheckout: false,
  validFrom: '', validTo: '',
  applicableRatePlanIds: [],
  autoApply: true,
}

export default function PackagesPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [packages, setPackages] = useState<PackageDeal[]>([])
  const [ratePlans, setRatePlans] = useState<RatePlan[]>([])
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)
  const [eligible, setEligible] = useState<Eligible[]>([])
  const [applyingId, setApplyingId] = useState<string | null>(null)
  const { confirm, ConfirmHost } = useConfirm()

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const [pkgRes, planRes, eligRes] = await Promise.all([
        supabase.from('package_deals').select('*').eq('property_id', propertyId).order('min_nights'),
        supabase.from('rate_plans').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
        supabase.rpc('package_eligible_reservations', { p_property_id: propertyId }),
      ])
      if (pkgRes.error) toast.error(pkgRes.error.message)
      setPackages((pkgRes.data ?? []).map(packageDealMapper.fromDb))
      setRatePlans((planRes.data ?? []).map(ratePlanMapper.fromDb))
      setEligible(((eligRes.data as { reservations?: Eligible[] } | null)?.reservations) ?? [])
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  const applyPackage = async (r: Eligible) => {
    setApplyingId(r.reservation_id)
    try {
      const { data, error } = await supabase.rpc('auto_apply_package_discount', { p_reservation_id: r.reservation_id })
      const res = data as { ok: boolean; reason?: string; package_name?: string; discount_amount?: number } | null
      if (error || !res?.ok) {
        toast.error(res?.reason === 'package_already_applied' ? 'Reserva já tem pacote.'
          : res?.reason === 'no_eligible_package' ? 'Nenhum pacote elegível agora.'
          : 'Não foi possível aplicar. Tente de novo em um momento.')
        return
      }
      toast.success(`${res.package_name} · −${formatBRL(Number(res.discount_amount ?? 0))}`)
      await load()
    } finally {
      setApplyingId(null)
    }
  }

  usePageBootstrap(load, setLoading)

  const startCreate = () => {
    setEditingId(null)
    setForm(emptyForm)
    setShowForm(true)
  }

  const startEdit = (p: PackageDeal) => {
    setEditingId(p.id)
    setForm({
      code: p.code,
      name: p.name,
      description: p.description ?? '',
      minNights: String(p.minNights),
      maxNights: p.maxNights ? String(p.maxNights) : '',
      discountType: p.discountType,
      discountValue: String(p.discountValue),
      includesBreakfast: p.includesBreakfast,
      includesParking: p.includesParking,
      includesLateCheckout: p.includesLateCheckout,
      validFrom: p.validFrom ? p.validFrom.toISOString().slice(0, 10) : '',
      validTo: p.validTo ? p.validTo.toISOString().slice(0, 10) : '',
      applicableRatePlanIds: p.applicableRatePlanIds ?? [],
      autoApply: p.autoApply,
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

  const save = async () => {
    if (!propertyId) return
    if (!form.code.trim() || !form.name.trim()) {
      toast.error('Código e nome são obrigatórios')
      return
    }
    const minN = parseInt(form.minNights)
    if (isNaN(minN) || minN < 2) {
      toast.error('Mínimo de noites precisa ser ≥ 2')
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
      min_nights: minN,
      max_nights: form.maxNights ? parseInt(form.maxNights) : null,
      discount_type: form.discountType,
      discount_value: dv,
      includes_breakfast: form.includesBreakfast,
      includes_parking: form.includesParking,
      includes_late_checkout: form.includesLateCheckout,
      valid_from: form.validFrom || null,
      valid_to: form.validTo || null,
      applicable_rate_plan_ids: form.applicableRatePlanIds.length ? form.applicableRatePlanIds : null,
      auto_apply: form.autoApply,
    }

    if (editingId) {
      const { error } = await supabase.from('package_deals').update(payload).eq('id', editingId)
      if (error) { toast.error(error.message); setBusy(false); return }
      toast.success('Pacote atualizado')
    } else {
      const id = `pkg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
      const { error } = await supabase
        .from('package_deals')
        .insert({ ...payload, id, property_id: propertyId, active: true })
      if (error) { toast.error(error.message); setBusy(false); return }
      toast.success('Pacote criado')
    }

    cancel()
    setBusy(false)
    load()
  }

  const remove = async (id: string) => {
    const ok = await confirm({
      title: 'Remover este pacote?',
      description: 'Reservas com o pacote aplicado mantêm o desconto.',
      confirmLabel: 'Remover',
      variant: 'danger',
    })
    if (!ok) return
    const { error } = await supabase.from('package_deals').delete().eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Pacote removido')
    load()
  }

  const formatDiscount = (p: PackageDeal): string => {
    if (p.discountType === 'percent') return `${p.discountValue}% off`
    if (p.discountType === 'fixed') return `R$ ${p.discountValue.toFixed(2)} off`
    return `${p.discountValue} ${p.discountValue === 1 ? 'noite' : 'noites'} grátis`
  }

  return (
    <div className="page-enter min-h-screen">
      <Header title="Pacotes multi-noite" />
      <div className="mx-auto max-w-4xl px-5 md:px-10 py-8 space-y-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <Reveal className="min-w-0 max-w-2xl">
            <p className="kicker mb-3">Configurações · comercial</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">Pacotes multi-noite</h1>
            <p className="mt-2 text-sm text-ink-400">Descontos automáticos para estadias mais longas.</p>
            <p className="mono-label mt-3">
              {packages.length} {packages.length === 1 ? 'pacote configurado' : 'pacotes configurados'}
            </p>
          </Reveal>
          <button
            onClick={startCreate}
            className="cc-btn-primary !py-2"
          >
            <Plus size={16} strokeWidth={1.5} />
            Novo pacote
          </button>
        </div>

        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 md:p-7 space-y-5 animate-slide-up">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-[26px] leading-tight text-ink-700">
                {editingId ? 'Editar pacote' : 'Novo pacote'}
              </h3>
              <button onClick={cancel} aria-label="Fechar" className="inline-flex items-center justify-center w-9 h-9 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/[0.06] dark:hover:bg-bone-100/10 transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <FormField label="Código" hint="Ex: STAY3, LONG_WEEKEND">
                <input
                  value={form.code}
                  onChange={e => setForm({ ...form, code: e.target.value })}
                  className="input"
                  placeholder="STAY3"
                />
              </FormField>
              <FormField label="Nome">
                <input
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  className="input"
                  placeholder="Fim de semana 3 noites"
                />
              </FormField>
            </div>

            <FormField label="Descrição (opcional)">
              <textarea
                value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
                className="input min-h-[60px]"
                placeholder="Pacote especial pra estadias prolongadas"
              />
            </FormField>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <FormField label="Mínimo noites" hint="Estadia precisa ter pelo menos isso">
                <input
                  type="number" min="2"
                  value={form.minNights}
                  onChange={e => setForm({ ...form, minNights: e.target.value })}
                  className="input"
                />
              </FormField>
              <FormField label="Máximo noites (opcional)">
                <input
                  type="number" min="2"
                  value={form.maxNights}
                  onChange={e => setForm({ ...form, maxNights: e.target.value })}
                  className="input"
                  placeholder="Ilimitado"
                />
              </FormField>
              <FormField label="Tipo de desconto">
                <select
                  value={form.discountType}
                  onChange={e => setForm({ ...form, discountType: e.target.value as FormState['discountType'] })}
                  className="input"
                >
                  <option value="percent">Percentual (%)</option>
                  <option value="fixed">Valor fixo (R$)</option>
                  <option value="free_nights">Noites grátis</option>
                </select>
              </FormField>
            </div>

            <FormField
              label={
                form.discountType === 'percent' ? 'Desconto (%)' :
                form.discountType === 'fixed' ? 'Desconto (R$)' :
                'Quantas noites grátis?'
              }
              hint={
                form.discountType === 'free_nights'
                  ? 'Ex: 1 = "fique 5, pague 4"'
                  : undefined
              }
            >
              <input
                type="number" min="0" step={form.discountType === 'free_nights' ? '1' : '0.01'}
                value={form.discountValue}
                onChange={e => setForm({ ...form, discountValue: e.target.value })}
                className="input max-w-xs"
              />
            </FormField>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <FormField label="Válido a partir de (opcional)">
                <input
                  type="date"
                  value={form.validFrom}
                  onChange={e => setForm({ ...form, validFrom: e.target.value })}
                  className="input"
                />
              </FormField>
              <FormField label="Válido até (opcional)">
                <input
                  type="date"
                  value={form.validTo}
                  onChange={e => setForm({ ...form, validTo: e.target.value })}
                  className="input"
                />
              </FormField>
            </div>

            <div className="space-y-2 pt-3 border-t border-bone-200">
              <label className="cc-label">Inclusões</label>
              <label className="flex items-center gap-2.5 text-sm text-ink-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.includesBreakfast}
                  onChange={e => setForm({ ...form, includesBreakfast: e.target.checked })}
                  className="h-4 w-4 rounded accent-sage-500"
                />
                <Coffee size={14} strokeWidth={1.5} className="text-ink-400" />
                <span>Inclui café da manhã</span>
              </label>
              <label className="flex items-center gap-2.5 text-sm text-ink-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.includesParking}
                  onChange={e => setForm({ ...form, includesParking: e.target.checked })}
                  className="h-4 w-4 rounded accent-sage-500"
                />
                <Car size={14} strokeWidth={1.5} className="text-ink-400" />
                <span>Inclui estacionamento</span>
              </label>
              <label className="flex items-center gap-2.5 text-sm text-ink-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.includesLateCheckout}
                  onChange={e => setForm({ ...form, includesLateCheckout: e.target.checked })}
                  className="h-4 w-4 rounded accent-sage-500"
                />
                <Clock size={14} strokeWidth={1.5} className="text-ink-400" />
                <span>Inclui late check-out</span>
              </label>
            </div>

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
                      {checked && <Check size={11} strokeWidth={1.5} className="inline mr-1" />}
                      {rp.name}
                    </button>
                  )
                })}
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-ink-700 pt-3 border-t border-bone-200">
              <input
                type="checkbox"
                checked={form.autoApply}
                onChange={e => setForm({ ...form, autoApply: e.target.checked })}
                className="h-4 w-4 rounded accent-sage-500"
              />
              <span>Aplicar automaticamente quando critérios forem atendidos</span>
            </label>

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
        ) : packages.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<Package size={24} strokeWidth={1.5} />}
              title="Nenhum pacote configurado."
              description="Crie pacotes para incentivar estadias mais longas."
              meta="pacotes · 0"
              action={
                <button onClick={startCreate} className="cc-btn-secondary">
                  <Plus size={14} strokeWidth={1.5} /> Novo pacote
                </button>
              }
            />
          </div>
        ) : (
          <div className="space-y-3">
            {packages.map(p => (
              <div key={p.id} className={cn(
                'card-luxury p-5',
                !p.active && 'opacity-60',
              )}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] border border-bone-300 bg-bone-100 text-ink-600 px-2 py-0.5 rounded-full">
                        {p.code}
                      </span>
                      <h3 className="font-display text-xl leading-tight text-ink-700">{p.name}</h3>
                      <span className="text-xs font-mono tabular-nums bg-sage-50 border border-sage-200 text-sage-700 px-2 py-0.5 rounded-full">
                        {formatDiscount(p)}
                      </span>
                      {p.autoApply && (
                        <span className="text-[10px] font-mono uppercase tracking-[0.08em] text-clay-600 bg-clay-50 border border-clay-200 px-2 py-0.5 rounded-full">
                          Auto
                        </span>
                      )}
                    </div>
                    {p.description && (
                      <p className="text-sm text-ink-500 mb-2">{p.description}</p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-ink-400">
                      <span>
                        {p.minNights}{p.maxNights ? `–${p.maxNights}` : '+'} noites
                      </span>
                      {p.validFrom && (
                        <span>
                          {p.validFrom.toLocaleDateString(getBcpLocaleNow())}
                          {p.validTo && ` → ${p.validTo.toLocaleDateString(getBcpLocaleNow())}`}
                        </span>
                      )}
                    </div>
                    {(p.includesBreakfast || p.includesParking || p.includesLateCheckout) && (
                      <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-ink-500">
                        {p.includesBreakfast && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-bone-200 bg-bone-100 px-2 py-0.5">
                            <Coffee size={11} strokeWidth={1.5} />Café
                          </span>
                        )}
                        {p.includesParking && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-bone-200 bg-bone-100 px-2 py-0.5">
                            <Car size={11} strokeWidth={1.5} />Estacionamento
                          </span>
                        )}
                        {p.includesLateCheckout && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-bone-200 bg-bone-100 px-2 py-0.5">
                            <Clock size={11} strokeWidth={1.5} />Late check-out
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    <button onClick={() => startEdit(p)}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/[0.06] dark:hover:bg-bone-100/10 transition-colors duration-mh-fast">
                      <Edit2 size={14} strokeWidth={1.5} /><span className="sr-only">Editar</span>
                    </button>
                    <button onClick={() => remove(p.id)}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-full text-ink-400 hover:text-status-alert hover:bg-status-alert/10 transition-colors duration-mh-fast">
                      <Trash2 size={14} strokeWidth={1.5} /><span className="sr-only">Remover</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <section className="card-luxury overflow-hidden">
          <div className="px-5 py-4 border-b border-cc-border flex items-baseline justify-between gap-3">
            <div>
              <h2 className="font-display text-xl text-ink-700">Reservas elegíveis</h2>
              <p className="mono-label mt-0.5">pacotes automáticos que ainda não foram aplicados</p>
            </div>
            <span className="mono-label">{eligible.length}</span>
          </div>
          {eligible.length === 0 ? (
            <EmptyState title="Nenhuma reserva elegível." meta="chegadas futuras sem pacote conferidas" className="py-8" />
          ) : (
            <ul className="divide-y divide-cc-border">
              {eligible.map(r => (
                <li key={r.reservation_id} className="px-5 py-3 flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <Link href={`/manager/reservations/${r.reservation_id}`} className="text-sm text-ink-700 font-medium hover:underline">
                      {r.guest_name ?? 'Hóspede'} · {r.confirmation_code}
                    </Link>
                    <p className="mono-label">
                      {new Date(r.check_in_date + 'T12:00:00').toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: '2-digit' })} · {r.nights} {r.nights === 1 ? 'noite' : 'noites'} · {r.package_name}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[12px] tabular-nums text-ink-500">
                      {formatBRL(r.total_amount)} → <span className="text-sage-700">{formatBRL(r.total_amount - r.discount)}</span>
                    </span>
                    <button type="button" onClick={() => applyPackage(r)} disabled={applyingId === r.reservation_id} className="cc-btn-secondary !py-1.5 !text-xs">
                      <Check size={13} strokeWidth={1.5} />Aplicar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <ConfirmHost />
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
