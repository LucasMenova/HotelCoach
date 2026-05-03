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
 * Sprint 12 · liquid glass · DOMUS pattern
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2, Edit2, Save, X, Coffee, Car, Clock, Check } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { packageDealMapper, ratePlanMapper } from '@/lib/db-mappers'
import type { PackageDeal, RatePlan } from '@/lib/types'
import { cn } from '@/lib/utils'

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

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const [pkgRes, planRes] = await Promise.all([
      supabase.from('package_deals').select('*').eq('property_id', propertyId).order('min_nights'),
      supabase.from('rate_plans').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
    ])
    if (pkgRes.error) toast.error(pkgRes.error.message)
    setPackages((pkgRes.data ?? []).map(packageDealMapper.fromDb))
    setRatePlans((planRes.data ?? []).map(ratePlanMapper.fromDb))
    setLoading(false)
  }, [propertyId, authLoading, currentUser])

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
    if (!confirm('Remover este pacote? Reservas com pacote aplicado mantêm o desconto.')) return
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
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Pacotes multi-noite" />
      <div className="mx-auto max-w-4xl px-6 md:px-10 py-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Pacotes multi-noite</h1>
            <p className="text-sm text-ink-500 mt-1">
              {packages.length} {packages.length === 1 ? 'pacote' : 'pacotes'} configurado{packages.length !== 1 && 's'}
            </p>
          </div>
          <button
            onClick={startCreate}
            className="bg-clay-400 hover:bg-clay-500 text-white px-4 py-2 rounded-full text-sm font-medium inline-flex items-center gap-2 transition-colors"
          >
            <Plus size={16} strokeWidth={1.5} />
            Novo pacote
          </button>
        </div>

        {showForm && (
          <div className="card-glass p-6 space-y-4 ring-1 ring-clay-300/50">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl text-ink-700">
                {editingId ? 'Editar pacote' : 'Novo pacote'}
              </h3>
              <button onClick={cancel} className="text-ink-500 hover:text-ink-700">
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

            <div className="space-y-2 pt-3 border-t border-bone-300/40">
              <label className="block text-xs font-medium text-ink-700 mb-2">Inclusões</label>
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input
                  type="checkbox"
                  checked={form.includesBreakfast}
                  onChange={e => setForm({ ...form, includesBreakfast: e.target.checked })}
                  className="rounded border-bone-400"
                />
                <Coffee size={14} strokeWidth={1.5} className="text-ink-500" />
                <span>Inclui café da manhã</span>
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input
                  type="checkbox"
                  checked={form.includesParking}
                  onChange={e => setForm({ ...form, includesParking: e.target.checked })}
                  className="rounded border-bone-400"
                />
                <Car size={14} strokeWidth={1.5} className="text-ink-500" />
                <span>Inclui estacionamento</span>
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input
                  type="checkbox"
                  checked={form.includesLateCheckout}
                  onChange={e => setForm({ ...form, includesLateCheckout: e.target.checked })}
                  className="rounded border-bone-400"
                />
                <Clock size={14} strokeWidth={1.5} className="text-ink-500" />
                <span>Inclui late check-out</span>
              </label>
            </div>

            <div className="space-y-2 pt-3 border-t border-bone-300/40">
              <label className="block text-xs font-medium text-ink-700 mb-1">
                Tarifas elegíveis
                <span className="ml-2 font-normal text-ink-400">(vazio = todas)</span>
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
                        'px-3 py-1 rounded-full text-xs border transition-colors',
                        checked
                          ? 'bg-sage-100 border-sage-500 text-sage-800'
                          : 'border-bone-400 text-ink-500 hover:border-bone-500',
                      )}
                    >
                      {checked && <Check size={11} strokeWidth={2} className="inline mr-1" />}
                      {rp.name}
                    </button>
                  )
                })}
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-ink-700 pt-3 border-t border-bone-300/40">
              <input
                type="checkbox"
                checked={form.autoApply}
                onChange={e => setForm({ ...form, autoApply: e.target.checked })}
                className="rounded border-bone-400"
              />
              <span>Aplicar automaticamente quando critérios forem atendidos</span>
            </label>

            <div className="flex justify-end gap-2 pt-3 border-t border-bone-300/40">
              <button onClick={cancel} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">
                Cancelar
              </button>
              <button
                onClick={save}
                disabled={busy}
                className="bg-clay-400 hover:bg-clay-500 text-white px-4 py-2 rounded-full text-sm font-medium inline-flex items-center gap-2 disabled:opacity-50"
              >
                <Save size={14} strokeWidth={1.5} />
                {busy ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="card-glass p-12 text-center text-sm text-ink-500">Carregando…</div>
        ) : packages.length === 0 ? (
          <div className="card-glass p-12 text-center">
            <p className="font-display text-lg text-ink-600 mb-1">Nenhum pacote configurado.</p>
            <p className="text-sm text-ink-500">Crie pacotes pra incentivar estadias mais longas.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {packages.map(p => (
              <div key={p.id} className={cn(
                'card-glass p-4 hover:ring-1 hover:ring-sage-300/50 transition-all',
                !p.active && 'opacity-60',
              )}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className="font-mono text-[10px] uppercase tracking-wide bg-bone-200/60 text-ink-700 px-1.5 py-0.5 rounded">
                        {p.code}
                      </span>
                      <h3 className="font-display text-lg text-ink-700">{p.name}</h3>
                      <span className="text-xs bg-sage-100/80 text-sage-800 px-2 py-0.5 rounded-full font-medium">
                        {formatDiscount(p)}
                      </span>
                      {p.autoApply && (
                        <span className="text-[10px] uppercase tracking-wide text-clay-600 bg-clay-100/40 px-1.5 py-0.5 rounded">
                          Auto
                        </span>
                      )}
                    </div>
                    {p.description && (
                      <p className="text-sm text-ink-500 mb-2">{p.description}</p>
                    )}
                    <div className="text-xs text-ink-500 mt-2">
                      <span>
                        {p.minNights}{p.maxNights ? `–${p.maxNights}` : '+'} noites
                      </span>
                      {p.validFrom && (
                        <span className="ml-3">
                          {p.validFrom.toLocaleDateString('pt-BR')}
                          {p.validTo && ` → ${p.validTo.toLocaleDateString('pt-BR')}`}
                        </span>
                      )}
                    </div>
                    {(p.includesBreakfast || p.includesParking || p.includesLateCheckout) && (
                      <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-ink-500">
                        {p.includesBreakfast && (
                          <span className="inline-flex items-center gap-1">
                            <Coffee size={11} strokeWidth={1.5} />Café
                          </span>
                        )}
                        {p.includesParking && (
                          <span className="inline-flex items-center gap-1">
                            <Car size={11} strokeWidth={1.5} />Estacionamento
                          </span>
                        )}
                        {p.includesLateCheckout && (
                          <span className="inline-flex items-center gap-1">
                            <Clock size={11} strokeWidth={1.5} />Late C/O
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    <button onClick={() => startEdit(p)}
                      className="p-1.5 rounded text-ink-500 hover:bg-bone-200/60 hover:text-ink-700">
                      <Edit2 size={14} strokeWidth={1.5} />
                    </button>
                    <button onClick={() => remove(p.id)}
                      className="p-1.5 rounded text-status-alert hover:bg-status-alert/10">
                      <Trash2 size={14} strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function FormField({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-ink-700 mb-1">{label}</label>
      {children}
      {hint && <p className="text-[10px] text-ink-500 mt-1">{hint}</p>}
    </div>
  )
}
