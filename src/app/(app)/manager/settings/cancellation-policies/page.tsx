'use client'

/**
 * Políticas de cancelamento — CRUD por hotel.
 *
 * Cada política define:
 *   · janela grátis (free_until_hours)
 *   · multa por cancelamento tardio (% do total)
 *   · multa por no-show (% do total)
 *   · multa por check-out antecipado (% do restante)
 *   · permite modificação? até quantas horas antes?
 *
 * Uma política pode ser marcada como "default" — usada quando rate_plan
 * não tem política específica.
 *
 * Sprint 12 · Mobius Hotel liquid glass
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2, Star, AlertCircle, Edit2, Save, X, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cancellationPolicyMapper } from '@/lib/db-mappers'
import type { CancellationPolicy } from '@/lib/types'
import { cn } from '@/lib/utils'

type FormState = {
  code: string
  name: string
  description: string
  freeUntilHours: string
  lateCancelFeePct: string
  noShowFeePct: string
  earlyCheckoutFeePct: string
  allowModification: boolean
  modificationUntilHours: string
  isDefault: boolean
}

const emptyForm: FormState = {
  code: '', name: '', description: '',
  freeUntilHours: '48',
  lateCancelFeePct: '100',
  noShowFeePct: '100',
  earlyCheckoutFeePct: '0',
  allowModification: true,
  modificationUntilHours: '24',
  isDefault: false,
}

export default function CancellationPoliciesPage() {
  const { t } = useTheme()
  const { currentProperty } = useProperty()
  const { currentUser, loading: authLoading } = useAuth()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [policies, setPolicies] = useState<CancellationPolicy[]>([])
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    const { data, error } = await supabase
      .from('cancellation_policies')
      .select('*')
      .eq('property_id', propertyId)
      .order('is_default', { ascending: false })
      .order('name')
    if (error) toast.error(error.message)
    setPolicies((data ?? []).map(cancellationPolicyMapper.fromDb))
    setLoading(false)
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const startCreate = () => {
    setEditingId(null)
    setForm(emptyForm)
    setShowForm(true)
  }

  const startEdit = (p: CancellationPolicy) => {
    setEditingId(p.id)
    setForm({
      code: p.code,
      name: p.name,
      description: p.description ?? '',
      freeUntilHours: String(p.freeUntilHours),
      lateCancelFeePct: String(p.lateCancelFeePct),
      noShowFeePct: String(p.noShowFeePct),
      earlyCheckoutFeePct: String(p.earlyCheckoutFeePct),
      allowModification: p.allowModification,
      modificationUntilHours: String(p.modificationUntilHours),
      isDefault: p.isDefault,
    })
    setShowForm(true)
  }

  const cancel = () => {
    setShowForm(false)
    setEditingId(null)
    setForm(emptyForm)
  }

  const save = async () => {
    if (!propertyId) return
    if (!form.code.trim() || !form.name.trim()) {
      toast.error('Código e nome são obrigatórios')
      return
    }
    setBusy(true)

    const payload = {
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      description: form.description.trim() || null,
      free_until_hours: parseInt(form.freeUntilHours) || 0,
      late_cancel_fee_pct: parseFloat(form.lateCancelFeePct) || 0,
      no_show_fee_pct: parseFloat(form.noShowFeePct) || 0,
      early_checkout_fee_pct: parseFloat(form.earlyCheckoutFeePct) || 0,
      allow_modification: form.allowModification,
      modification_until_hours: parseInt(form.modificationUntilHours) || 0,
      is_default: form.isDefault,
    }

    // Se marcou como default, desmarcar outros primeiro
    if (form.isDefault) {
      await supabase
        .from('cancellation_policies')
        .update({ is_default: false })
        .eq('property_id', propertyId)
        .neq('id', editingId ?? '')
    }

    if (editingId) {
      const { error } = await supabase
        .from('cancellation_policies')
        .update(payload)
        .eq('id', editingId)
      if (error) { toast.error(error.message); setBusy(false); return }
      toast.success('Política atualizada')
    } else {
      const id = `cp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
      const { error } = await supabase
        .from('cancellation_policies')
        .insert({ ...payload, id, property_id: propertyId, active: true })
      if (error) { toast.error(error.message); setBusy(false); return }
      toast.success('Política criada')
    }

    cancel()
    setBusy(false)
    load()
  }

  const remove = async (id: string) => {
    if (!confirm('Remover esta política? Reservas existentes mantêm o snapshot.')) return
    const { error } = await supabase.from('cancellation_policies').delete().eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Política removida')
    load()
  }

  const setAsDefault = async (id: string) => {
    if (!propertyId) return
    await supabase
      .from('cancellation_policies')
      .update({ is_default: false })
      .eq('property_id', propertyId)
    const { error } = await supabase
      .from('cancellation_policies')
      .update({ is_default: true })
      .eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Política padrão atualizada')
    load()
  }

  return (
    <div className="page-enter min-h-screen">
      <Header title="Políticas de cancelamento" />
      <div className="mx-auto max-w-4xl px-5 md:px-10 py-8 space-y-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <Reveal className="min-w-0 max-w-2xl">
            <p className="kicker mb-3">Configurações · comercial</p>
            <h1 className="font-display text-ink-700 text-mh-display-m lg:text-mh-display-l">Políticas de cancelamento</h1>
            <p className="mt-2 text-sm text-ink-400">Janela grátis, multas e regras de alteração ligadas às tarifas.</p>
            <p className="mono-label mt-3">
              {policies.length} {policies.length === 1 ? 'política configurada' : 'políticas configuradas'}
            </p>
          </Reveal>
          <button
            onClick={startCreate}
            className="cc-btn-primary !py-2"
          >
            <Plus size={16} strokeWidth={1.5} />
            Nova política
          </button>
        </div>

        {showForm && (
          <div className="glass-strong liquid-edge rounded-[28px] p-6 md:p-7 space-y-5 animate-slide-up">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-[26px] leading-tight text-ink-700">
                {editingId ? 'Editar política' : 'Nova política'}
              </h3>
              <button onClick={cancel} aria-label="Fechar" className="inline-flex items-center justify-center w-9 h-9 -mr-1.5 rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/[0.06] dark:hover:bg-bone-100/10 transition-colors duration-mh-fast">
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <FormField label="Código" hint="Ex: STANDARD, NRF, FLEX">
                <input
                  value={form.code}
                  onChange={e => setForm({ ...form, code: e.target.value })}
                  className="input"
                  placeholder="STANDARD"
                />
              </FormField>
              <FormField label="Nome">
                <input
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  className="input"
                  placeholder="Padrão · cancela grátis 48h antes"
                />
              </FormField>
            </div>

            <FormField label="Descrição (opcional)">
              <textarea
                value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
                className="input min-h-[60px]"
                placeholder="Ex: Aplicável a tarifas balcão e diretas"
              />
            </FormField>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <FormField label="Janela grátis (horas antes)" hint="Cancela sem multa até X horas antes do check-in">
                <input
                  type="number" min="0"
                  value={form.freeUntilHours}
                  onChange={e => setForm({ ...form, freeUntilHours: e.target.value })}
                  className="input"
                />
              </FormField>
              <FormField label="Multa cancelamento tardio (%)" hint="% do total cobrado se cancelar dentro da janela">
                <input
                  type="number" min="0" max="100"
                  value={form.lateCancelFeePct}
                  onChange={e => setForm({ ...form, lateCancelFeePct: e.target.value })}
                  className="input"
                />
              </FormField>
              <FormField label="Multa no-show (%)" hint="% do total quando hóspede não aparece">
                <input
                  type="number" min="0" max="100"
                  value={form.noShowFeePct}
                  onChange={e => setForm({ ...form, noShowFeePct: e.target.value })}
                  className="input"
                />
              </FormField>
              <FormField label="Multa check-out antecipado (%)" hint="% das diárias restantes">
                <input
                  type="number" min="0" max="100"
                  value={form.earlyCheckoutFeePct}
                  onChange={e => setForm({ ...form, earlyCheckoutFeePct: e.target.value })}
                  className="input"
                />
              </FormField>
            </div>

            <div className="space-y-3 pt-3 border-t border-bone-200">
              <label className="flex items-center gap-2.5 text-sm text-ink-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.allowModification}
                  onChange={e => setForm({ ...form, allowModification: e.target.checked })}
                  className="h-4 w-4 rounded accent-sage-500"
                />
                <span>Permite modificação de datas (estender/encurtar)</span>
              </label>
              {form.allowModification && (
                <div className="ml-6">
                  <FormField label="Modificação grátis até (horas antes)">
                    <input
                      type="number" min="0"
                      value={form.modificationUntilHours}
                      onChange={e => setForm({ ...form, modificationUntilHours: e.target.value })}
                      className="input max-w-xs"
                    />
                  </FormField>
                </div>
              )}
              <label className="flex items-center gap-2.5 text-sm text-ink-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isDefault}
                  onChange={e => setForm({ ...form, isDefault: e.target.checked })}
                  className="h-4 w-4 rounded accent-sage-500"
                />
                <span>Marcar como política padrão (usada quando tarifa não tem política)</span>
              </label>
            </div>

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
        ) : policies.length === 0 ? (
          <div className="card-luxury">
            <EmptyState
              icon={<ShieldCheck size={24} strokeWidth={1.5} />}
              title="Nenhuma política configurada."
              description="Crie a primeira para ligar às tarifas e proteger a receita."
              meta="políticas · 0"
              action={
                <button onClick={startCreate} className="cc-btn-secondary">
                  <Plus size={14} strokeWidth={1.5} /> Nova política
                </button>
              }
            />
          </div>
        ) : (
          <div className="space-y-3">
            {policies.map(p => (
              <div key={p.id} className="card-luxury p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] border border-bone-300 bg-bone-100 text-ink-600 px-2 py-0.5 rounded-full">
                        {p.code}
                      </span>
                      <h3 className="font-display text-xl leading-tight text-ink-700">{p.name}</h3>
                      {p.isDefault && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-[0.08em] text-sage-700 bg-sage-50 border border-sage-200 px-2 py-0.5 rounded-full">
                          <Star size={10} strokeWidth={1.5} fill="currentColor" />
                          Padrão
                        </span>
                      )}
                    </div>
                    {p.description && (
                      <p className="text-sm text-ink-500 mb-2">{p.description}</p>
                    )}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs mt-4 pt-4 border-t border-bone-200">
                      <PolicyStat label="Janela grátis" value={`${p.freeUntilHours}h`} />
                      <PolicyStat label="Multa tardia" value={`${p.lateCancelFeePct}%`} accent={p.lateCancelFeePct > 50 ? 'alert' : 'normal'} />
                      <PolicyStat label="No-show" value={`${p.noShowFeePct}%`} accent={p.noShowFeePct > 50 ? 'alert' : 'normal'} />
                      <PolicyStat label="Check-out antec." value={`${p.earlyCheckoutFeePct}%`} />
                    </div>
                    {!p.allowModification && (
                      <div className="mt-3 inline-flex items-center gap-1.5 text-[11px] text-status-attention-text">
                        <AlertCircle size={11} strokeWidth={1.5} />
                        Não permite modificação
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    {!p.isDefault && (
                      <button
                        onClick={() => setAsDefault(p.id)}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-full text-sage-600 hover:bg-sage-500/10 transition-colors duration-mh-fast"
                        title="Marcar como padrão"
                        aria-label="Marcar como padrão"
                      >
                        <Star size={14} strokeWidth={1.5} />
                      </button>
                    )}
                    <button
                      onClick={() => startEdit(p)}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-full text-ink-400 hover:text-ink-700 hover:bg-ink-700/[0.06] dark:hover:bg-bone-100/10 transition-colors duration-mh-fast"
                    >
                      <Edit2 size={14} strokeWidth={1.5} /><span className="sr-only">Editar</span>
                    </button>
                    <button
                      onClick={() => remove(p.id)}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-full text-ink-400 hover:text-status-alert hover:bg-status-alert/10 transition-colors duration-mh-fast"
                    >
                      <Trash2 size={14} strokeWidth={1.5} /><span className="sr-only">Remover</span>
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
      <label className="cc-label">{label}</label>
      {children}
      {hint && <p className="text-[11px] text-ink-400 mt-1.5">{hint}</p>}
    </div>
  )
}

function PolicyStat({ label, value, accent }: { label: string; value: string; accent?: 'alert' | 'normal' }) {
  return (
    <div>
      <div className="mono-label">{label}</div>
      <div className={cn(
        'font-display text-xl leading-tight tabular-nums mt-0.5',
        accent === 'alert' ? 'text-status-alert' : 'text-ink-700',
      )}>
        {value}
      </div>
    </div>
  )
}
