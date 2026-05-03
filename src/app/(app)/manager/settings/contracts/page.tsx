'use client'

/**
 * Contracts — contratos com tarifa confidencial.
 *
 * Tipos de tarifa:
 *   · flat: preço fixo por noite (R$ 350)
 *   · discount_pct: % de desconto sobre o BAR (15%)
 *   · rack_minus: valor fixo a menos do rack (R$ 100)
 *
 * Conecta a corporate_account (opcional) e cancellation_policy.
 * Se ligado a empresa, tarifa só aparece pra reservas dessa empresa.
 *
 * Sprint 13 · DOMUS pattern liquid glass
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, FileText, Edit2, Trash2, X, Save, ShieldCheck, Building2 } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { contractMapper, corporateAccountMapper, ratePlanMapper, roomTypeMapper, cancellationPolicyMapper } from '@/lib/db-mappers'
import type { Contract, CorporateAccount, RatePlan, RoomType, CancellationPolicy, ContractRateType } from '@/lib/types'
import { cn } from '@/lib/utils'

type FormState = {
  code: string
  name: string
  description: string
  corporateAccountId: string
  validFrom: string
  validTo: string
  rateType: ContractRateType
  rateValue: string
  applicableRoomTypeIds: string[]
  applicableRatePlanIds: string[]
  minNights: string
  commissionPct: string
  isNonRefundable: boolean
  cancellationPolicyId: string
  minimumRoomNightsYear: string
}

const emptyForm: FormState = {
  code: '', name: '', description: '',
  corporateAccountId: '',
  validFrom: '', validTo: '',
  rateType: 'flat', rateValue: '0',
  applicableRoomTypeIds: [], applicableRatePlanIds: [],
  minNights: '1', commissionPct: '0',
  isNonRefundable: false,
  cancellationPolicyId: '',
  minimumRoomNightsYear: '',
}

const RATE_TYPE_LABELS: Record<ContractRateType, string> = {
  flat: 'Flat (R$ fixo/noite)',
  discount_pct: 'Desconto % sobre BAR',
  rack_minus: 'Rack menos R$ fixo',
}

export default function ContractsPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [contracts, setContracts] = useState<Contract[]>([])
  const [accounts, setAccounts] = useState<CorporateAccount[]>([])
  const [ratePlans, setRatePlans] = useState<RatePlan[]>([])
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([])
  const [policies, setPolicies] = useState<CancellationPolicy[]>([])
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (authLoading || !currentUser || !propertyId) return
    setLoading(true)
    const [contRes, acctRes, rpRes, rtRes, polRes] = await Promise.all([
      supabase.from('contracts').select('*').eq('property_id', propertyId).order('created_at', { ascending: false }),
      supabase.from('corporate_accounts').select('*').eq('property_id', propertyId).eq('active', true).order('legal_name'),
      supabase.from('rate_plans').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
      supabase.from('room_types').select('*').eq('property_id', propertyId).eq('active', true).order('display_order'),
      supabase.from('cancellation_policies').select('*').eq('property_id', propertyId).eq('active', true),
    ])
    if (contRes.error) toast.error(contRes.error.message)
    setContracts((contRes.data ?? []).map(contractMapper.fromDb))
    setAccounts((acctRes.data ?? []).map(corporateAccountMapper.fromDb))
    setRatePlans((rpRes.data ?? []).map(ratePlanMapper.fromDb))
    setRoomTypes((rtRes.data ?? []).map(roomTypeMapper.fromDb))
    setPolicies((polRes.data ?? []).map(cancellationPolicyMapper.fromDb))
    setLoading(false)
  }, [propertyId, authLoading, currentUser])

  usePageBootstrap(load, setLoading)

  const startCreate = () => {
    setEditingId(null)
    setForm(emptyForm)
    setShowForm(true)
  }

  const startEdit = (c: Contract) => {
    setEditingId(c.id)
    setForm({
      code: c.code,
      name: c.name,
      description: c.description ?? '',
      corporateAccountId: c.corporateAccountId ?? '',
      validFrom: c.validFrom.toISOString().slice(0, 10),
      validTo: c.validTo.toISOString().slice(0, 10),
      rateType: c.rateType,
      rateValue: String(c.rateValue),
      applicableRoomTypeIds: c.applicableRoomTypeIds ?? [],
      applicableRatePlanIds: c.applicableRatePlanIds ?? [],
      minNights: c.minNights ? String(c.minNights) : '1',
      commissionPct: String(c.commissionPct),
      isNonRefundable: c.isNonRefundable,
      cancellationPolicyId: c.cancellationPolicyId ?? '',
      minimumRoomNightsYear: c.minimumRoomNightsYear ? String(c.minimumRoomNightsYear) : '',
    })
    setShowForm(true)
  }

  const cancel = () => {
    setShowForm(false)
    setEditingId(null)
    setForm(emptyForm)
  }

  const toggle = (field: 'applicableRoomTypeIds' | 'applicableRatePlanIds', id: string) => {
    setForm(f => ({
      ...f,
      [field]: f[field].includes(id) ? f[field].filter(x => x !== id) : [...f[field], id],
    }))
  }

  const save = async () => {
    if (!propertyId) return
    if (!form.code.trim() || !form.name.trim() || !form.validFrom || !form.validTo) {
      toast.error('Preencha código, nome e datas')
      return
    }
    const rv = parseFloat(form.rateValue)
    if (isNaN(rv) || rv < 0) {
      toast.error('Valor de tarifa inválido')
      return
    }
    setBusy(true)

    const payload = {
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      description: form.description.trim() || null,
      corporate_account_id: form.corporateAccountId || null,
      valid_from: form.validFrom,
      valid_to: form.validTo,
      rate_type: form.rateType,
      rate_value: rv,
      applicable_room_type_ids: form.applicableRoomTypeIds.length ? form.applicableRoomTypeIds : null,
      applicable_rate_plan_ids: form.applicableRatePlanIds.length ? form.applicableRatePlanIds : null,
      min_nights: form.minNights ? parseInt(form.minNights) : null,
      commission_pct: parseFloat(form.commissionPct) || 0,
      is_non_refundable: form.isNonRefundable,
      cancellation_policy_id: form.cancellationPolicyId || null,
      minimum_room_nights_year: form.minimumRoomNightsYear ? parseInt(form.minimumRoomNightsYear) : null,
    }

    if (editingId) {
      const { error } = await supabase.from('contracts').update(payload).eq('id', editingId)
      if (error) { toast.error(error.message); setBusy(false); return }
      toast.success('Contrato atualizado')
    } else {
      const id = `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
      const { error } = await supabase
        .from('contracts')
        .insert({ ...payload, id, property_id: propertyId, active: true })
      if (error) { toast.error(error.message); setBusy(false); return }
      toast.success('Contrato criado')
    }
    cancel()
    setBusy(false)
    load()
  }

  const remove = async (id: string) => {
    if (!confirm('Desativar contrato? Reservas existentes mantém o snapshot.')) return
    const { error } = await supabase.from('contracts').update({ active: false }).eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Contrato desativado')
    load()
  }

  const formatRate = (c: Contract): string => {
    if (c.rateType === 'flat') return `R$ ${c.rateValue.toFixed(2)}/noite`
    if (c.rateType === 'discount_pct') return `${c.rateValue}% off BAR`
    return `Rack - R$ ${c.rateValue.toFixed(2)}`
  }

  return (
    <div className="page-enter min-h-screen glass-canvas">
      <Header title="Contratos" />
      <div className="mx-auto max-w-5xl px-6 md:px-10 py-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl text-ink-700">Contratos</h1>
            <p className="text-sm text-ink-500 mt-1">
              Tarifas confidenciais e regras por empresa, agência ou parceiro
            </p>
          </div>
          <button onClick={startCreate} className="cc-btn-primary">
            <Plus size={16} strokeWidth={1.5} />
            Novo contrato
          </button>
        </div>

        {showForm && (
          <div className="card-glass p-6 space-y-4 ring-1 ring-clay-300/50">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl text-ink-700">
                {editingId ? 'Editar contrato' : 'Novo contrato'}
              </h3>
              <button onClick={cancel} className="text-ink-500 hover:text-ink-700">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="Código">
                <input value={form.code} onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })} className="input" placeholder="IBM-2026" />
              </Field>
              <Field label="Nome">
                <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className="input" placeholder="IBM 2026 — Tarifa Corporativa" />
              </Field>
            </div>

            <Field label="Descrição (opcional)">
              <textarea value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} className="input min-h-[60px]" />
            </Field>

            <Field label="Empresa vinculada (opcional)">
              <select value={form.corporateAccountId} onChange={e => setForm({ ...form, corporateAccountId: e.target.value })} className="input">
                <option value="">— sem empresa específica —</option>
                {accounts.map(a => (
                  <option key={a.id} value={a.id}>{a.code} · {a.legalName}</option>
                ))}
              </select>
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Válido de">
                <input type="date" value={form.validFrom} onChange={e => setForm({ ...form, validFrom: e.target.value })} className="input" />
              </Field>
              <Field label="Válido até">
                <input type="date" value={form.validTo} onChange={e => setForm({ ...form, validTo: e.target.value })} className="input" />
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-bone-300/40">
              <Field label="Tipo de tarifa">
                <select value={form.rateType} onChange={e => setForm({ ...form, rateType: e.target.value as ContractRateType })} className="input">
                  {Object.entries(RATE_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </Field>
              <Field label={form.rateType === 'flat' ? 'Tarifa (R$/noite)' : form.rateType === 'discount_pct' ? 'Desconto (%)' : 'Valor a menos (R$)'}>
                <input type="number" min="0" step="0.01" value={form.rateValue} onChange={e => setForm({ ...form, rateValue: e.target.value })} className="input" />
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Field label="Mín noites">
                <input type="number" min="1" value={form.minNights} onChange={e => setForm({ ...form, minNights: e.target.value })} className="input" />
              </Field>
              <Field label="Comissão (%)">
                <input type="number" min="0" max="100" step="0.1" value={form.commissionPct} onChange={e => setForm({ ...form, commissionPct: e.target.value })} className="input" />
              </Field>
              <Field label="RN/ano mínimo (opcional)">
                <input type="number" min="0" value={form.minimumRoomNightsYear} onChange={e => setForm({ ...form, minimumRoomNightsYear: e.target.value })} className="input" placeholder="100" />
              </Field>
            </div>

            <div className="space-y-2 pt-3 border-t border-bone-300/40">
              <label className="block text-xs font-medium text-ink-700 mb-1">
                Tipos de quarto aplicáveis <span className="text-ink-400 font-normal">(vazio = todos)</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {roomTypes.map(rt => {
                  const checked = form.applicableRoomTypeIds.includes(rt.id)
                  return (
                    <button key={rt.id} type="button" onClick={() => toggle('applicableRoomTypeIds', rt.id)}
                      className={cn(
                        'px-3 py-1 rounded-full text-xs border',
                        checked ? 'bg-sage-100 border-sage-500 text-sage-800' : 'border-bone-400 text-ink-500 hover:border-bone-500',
                      )}>
                      {rt.code} · {rt.name}
                    </button>
                  )
                })}
              </div>
            </div>

            {ratePlans.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-bone-300/40">
                <label className="block text-xs font-medium text-ink-700 mb-1">
                  Planos aplicáveis <span className="text-ink-400 font-normal">(vazio = todos)</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  {ratePlans.map(rp => {
                    const checked = form.applicableRatePlanIds.includes(rp.id)
                    return (
                      <button key={rp.id} type="button" onClick={() => toggle('applicableRatePlanIds', rp.id)}
                        className={cn(
                          'px-3 py-1 rounded-full text-xs border',
                          checked ? 'bg-sage-100 border-sage-500 text-sage-800' : 'border-bone-400 text-ink-500 hover:border-bone-500',
                        )}>
                        {rp.name}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2 pt-3 border-t border-bone-300/40">
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input type="checkbox" checked={form.isNonRefundable} onChange={e => setForm({ ...form, isNonRefundable: e.target.checked })} className="rounded border-bone-400" />
                Não-reembolsável (NRF)
              </label>
              <Field label="Política de cancelamento (opcional)">
                <select value={form.cancellationPolicyId} onChange={e => setForm({ ...form, cancellationPolicyId: e.target.value })} className="input">
                  <option value="">— usar padrão da propriedade —</option>
                  {policies.map(p => (
                    <option key={p.id} value={p.id}>{p.code} · {p.name}</option>
                  ))}
                </select>
              </Field>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-bone-300/40">
              <button onClick={cancel} className="px-4 py-2 text-sm text-ink-500 hover:text-ink-700">Cancelar</button>
              <button onClick={save} disabled={busy} className="cc-btn-primary disabled:opacity-50">
                <Save size={14} strokeWidth={1.5} />
                {busy ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </div>
        )}

        {/* Lista */}
        {loading ? (
          <div className="card-glass p-12 text-center text-sm text-ink-500">Carregando…</div>
        ) : contracts.length === 0 ? (
          <div className="card-glass p-12 text-center">
            <FileText size={32} strokeWidth={1.5} className="mx-auto text-ink-300 mb-3" />
            <p className="font-display text-lg text-ink-600 mb-1">Nenhum contrato cadastrado.</p>
            <p className="text-sm text-ink-500">Crie contratos pra empresas, agências e parceiros com tarifa diferenciada.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {contracts.map(c => {
              const account = accounts.find(a => a.id === c.corporateAccountId)
              const expired = c.validTo < new Date()
              return (
                <div key={c.id} className={cn(
                  'card-glass p-4 hover:ring-1 hover:ring-sage-300/50 transition-all',
                  !c.active && 'opacity-60',
                )}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <FileText size={16} strokeWidth={1.5} className="text-ink-500" />
                        <span className="font-mono text-[10px] uppercase tracking-wide bg-bone-200/60 text-ink-700 px-1.5 py-0.5 rounded">
                          {c.code}
                        </span>
                        <h3 className="font-display text-lg text-ink-700">{c.name}</h3>
                        <span className="text-xs bg-clay-100/60 text-clay-700 px-2 py-0.5 rounded-full font-medium">
                          {formatRate(c)}
                        </span>
                        {c.isNonRefundable && (
                          <span className="text-[10px] uppercase tracking-wide text-status-attention bg-status-attention/10 px-1.5 py-0.5 rounded">
                            NRF
                          </span>
                        )}
                        {expired && c.active && (
                          <span className="text-[10px] uppercase tracking-wide text-status-alert bg-status-alert/10 px-1.5 py-0.5 rounded">
                            Expirado
                          </span>
                        )}
                        {!c.active && (
                          <span className="text-[10px] uppercase tracking-wide text-ink-400 bg-bone-200 px-1.5 py-0.5 rounded">
                            Inativo
                          </span>
                        )}
                      </div>
                      {account && (
                        <div className="text-xs text-ink-500 mb-1 inline-flex items-center gap-1">
                          <Building2 size={11} strokeWidth={1.5} />
                          {account.legalName}
                        </div>
                      )}
                      <div className="text-xs text-ink-500 mt-1">
                        {c.validFrom.toLocaleDateString('pt-BR')} → {c.validTo.toLocaleDateString('pt-BR')}
                        {c.minNights && c.minNights > 1 && (
                          <span className="ml-3">Min {c.minNights} noites</span>
                        )}
                        {c.commissionPct > 0 && (
                          <span className="ml-3">Comissão {c.commissionPct}%</span>
                        )}
                        {c.minimumRoomNightsYear && (
                          <span className="ml-3">{c.minimumRoomNightsYear} RN/ano</span>
                        )}
                      </div>
                      {c.description && (
                        <p className="text-sm text-ink-500 mt-2">{c.description}</p>
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      <button onClick={() => startEdit(c)}
                        className="p-1.5 rounded text-ink-500 hover:bg-bone-200/60 hover:text-ink-700">
                        <Edit2 size={14} strokeWidth={1.5} />
                      </button>
                      <button onClick={() => remove(c.id)}
                        className="p-1.5 rounded text-status-alert hover:bg-status-alert/10">
                        <Trash2 size={14} strokeWidth={1.5} />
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

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-ink-700 mb-1">{label}</label>
      {children}
      {hint && <p className="text-[10px] text-ink-500 mt-1">{hint}</p>}
    </div>
  )
}
