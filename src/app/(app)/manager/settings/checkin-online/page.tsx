'use client'

/**
 * /manager/settings/checkin-online — o que o check-in online pede ao hóspede.
 *
 * RPCs (migration 117): checkin_online_settings_get / _save (owner/manager).
 * Afeta /checkin/[token]: documento, assinatura, pagamento do saldo,
 * caução (pré-autorização), exibição de valores, retenção da foto do
 * documento, horários e regras da casa (entram no texto dos termos, cujo
 * hash fica na assinatura do hóspede).
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Clock, CreditCard, FileSignature, IdCard, Loader2, Save, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import Header from '@/components/layout/Header'
import { PageTitle } from '@/components/shared/PageTitle'
import { Reveal } from '@/components/fx/Motion'
import { useTheme } from '@/contexts/ThemeContext'
import { useProperty } from '@/contexts/PropertyContext'
import { supabase } from '@/lib/supabase'
import { usePageBootstrap } from '@/lib/usePageBootstrap'
import { cn } from '@/lib/utils'

type Settings = {
  require_document: boolean
  require_signature: boolean
  payment_mode: 'off' | 'optional' | 'required'
  show_amounts: boolean
  deposit_amount: number
  document_retention_hours: number
  checkin_time: string
  checkout_time: string
  terms_version: string
  house_rules: string | null
  updated_at?: string | null
}

const RETENTION = [24, 48, 72, 168]
const PAYMENT_MODES: Array<{ id: Settings['payment_mode']; label: string; hint: string }> = [
  { id: 'off', label: 'Não cobrar', hint: 'tudo no hotel' },
  { id: 'optional', label: 'Opcional', hint: 'hóspede escolhe' },
  { id: 'required', label: 'Obrigatório', hint: 'antes de concluir' },
]

export default function CheckinOnlineSettingsPage() {
  const { tt } = useTheme()
  const { currentProperty } = useProperty()
  const propertyId = currentProperty?.id

  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<Settings | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [terms, setTerms] = useState('')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  const load = useCallback(async () => {
    if (!propertyId) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('checkin_online_settings_get', { p_property_id: propertyId })
      const r = data as { ok: boolean; settings?: Settings; terms_text?: string; can_edit?: boolean } | null
      if (!error && r?.ok && r.settings) {
        setForm(r.settings)
        setTerms(r.terms_text ?? '')
        setCanEdit(!!r.can_edit)
        setDirty(false)
      }
    } finally {
      setLoading(false)
    }
  }, [propertyId])

  usePageBootstrap(load, setLoading)

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
    setForm((f) => (f ? { ...f, [k]: v } : f))
    setDirty(true)
  }

  const save = async () => {
    if (!propertyId || !form) return
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.checkin_time) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(form.checkout_time)) {
      toast.error('Confira os horários de entrada e saída.')
      return
    }
    setSaving(true)
    const { data, error } = await supabase.rpc('checkin_online_settings_save', {
      p_property_id: propertyId,
      p_settings: { ...form, deposit_amount: Number(form.deposit_amount) || 0, house_rules: form.house_rules ?? '' },
    })
    setSaving(false)
    const r = data as { ok: boolean; settings?: Settings; terms_text?: string; error?: string } | null
    if (error || !r?.ok) {
      toast.error(`Não foi possível salvar. Tente de novo em um momento. código · ${r?.error ?? 'CK-500'}`)
      return
    }
    if (r.settings) setForm(r.settings)
    setTerms(r.terms_text ?? terms)
    setDirty(false)
    toast.success('Check-in online atualizado.')
  }

  return (
    <div>
      <Header title={tt('nav.checkinOnline', 'Check-in online')} />
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6 md:px-10 md:py-10">
        <Link href="/manager/pre-checkins" className="group inline-flex items-center gap-2 text-sm text-ink-400 transition-colors duration-mh-fast hover:text-ink-700">
          <ArrowLeft size={14} strokeWidth={1.5} className="transition-transform duration-mh-fast ease-mh group-hover:-translate-x-0.5" />
          {tt('nav.preCheckins', 'Pré-check-ins')}
        </Link>

        <Reveal>
          <PageTitle
            kicker={tt('nav.group.settings', 'Configurações')}
            title="Check-in {accent}."
            accent="online"
            subtitle={currentProperty?.name}
            actions={
              canEdit ? (
                <button type="button" onClick={() => void save()} disabled={!dirty || saving || !form} className="cc-btn-primary">
                  {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Save size={14} strokeWidth={1.5} />}
                  {saving ? 'Salvando…' : 'Salvar'}
                </button>
              ) : null
            }
          />
        </Reveal>

        {loading || !form ? (
          <div className="space-y-3" role="status">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-28 rounded-[24px] bg-ink-700/5 skeleton-shimmer" />
            ))}
          </div>
        ) : (
          <fieldset disabled={!canEdit || saving} className="space-y-5">
            <section className="card-luxury space-y-4 p-5 sm:p-6">
              <SectionHead icon={IdCard} title="O que o hóspede envia" />
              <Toggle checked={form.require_document} onChange={(v) => set('require_document', v)} label="Foto do documento obrigatória" hint="Sem ela, a etapa fica opcional." />
              <Toggle checked={form.require_signature} onChange={(v) => set('require_signature', v)} label="Assinatura em tela" hint="Sem ela, o hóspede só marca o aceite dos termos." />
              <div>
                <p className="cc-label">Retenção da foto do documento</p>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Retenção">
                  {RETENTION.map((h) => (
                    <Chip key={h} active={form.document_retention_hours === h} onClick={() => set('document_retention_hours', h)}>
                      {h === 168 ? '7 dias' : `${h} h`}
                    </Chip>
                  ))}
                </div>
                <p className="mono-label mt-1.5">contada a partir do dia de chegada · apagada do armazenamento automaticamente</p>
              </div>
            </section>

            <section className="card-luxury space-y-4 p-5 sm:p-6">
              <SectionHead icon={CreditCard} title="Pagamento" />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Pagamento do saldo">
                {PAYMENT_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={form.payment_mode === m.id}
                    onClick={() => set('payment_mode', m.id)}
                    className={cn(
                      'rounded-[16px] border px-3.5 py-3 text-left transition-colors duration-mh-fast',
                      form.payment_mode === m.id ? 'border-sage-500/40 bg-sage-500/[0.07]' : 'border-bone-200 hover:border-bone-300',
                    )}
                  >
                    <span className="block text-sm font-medium text-ink-700">{m.label}</span>
                    <span className="block text-[11px] text-ink-400">{m.hint}</span>
                  </button>
                ))}
              </div>
              <Toggle checked={form.show_amounts} onChange={(v) => set('show_amounts', v)} label="Mostrar valores ao hóspede" hint="Desligue para reservas faturadas para empresas." />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="cc-label">Caução (pré-autorização no cartão)</span>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-400">R$</span>
                    <input
                      type="number"
                      min={0}
                      step={50}
                      className="input !pl-10"
                      value={form.deposit_amount}
                      disabled={form.payment_mode === 'off'}
                      onChange={(e) => set('deposit_amount', Math.max(0, Number(e.target.value)))}
                    />
                  </div>
                  <span className="mono-label mt-1 block">0 = sem caução · liberada na saída</span>
                </label>
              </div>
              <p className="mono-label">reservas de Booking, Expedia, Airbnb, Decolar e Agoda não cobram saldo pelo link</p>
            </section>

            <section className="card-luxury space-y-4 p-5 sm:p-6">
              <SectionHead icon={Clock} title="Horários e regras" />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="cc-label">Entrada a partir de</span>
                  <input type="time" className="input" value={form.checkin_time} onChange={(e) => set('checkin_time', e.target.value)} />
                </label>
                <label className="block">
                  <span className="cc-label">Saída até</span>
                  <input type="time" className="input" value={form.checkout_time} onChange={(e) => set('checkout_time', e.target.value)} />
                </label>
                <label className="col-span-2 block sm:col-span-1">
                  <span className="cc-label">Versão dos termos</span>
                  <input className="input font-mono" maxLength={20} value={form.terms_version} onChange={(e) => set('terms_version', e.target.value)} />
                </label>
              </div>
              <label className="block">
                <span className="cc-label">Regras da casa</span>
                <textarea
                  className="input min-h-[120px]"
                  maxLength={4000}
                  value={form.house_rules ?? ''}
                  placeholder="Silêncio após as 22h. Piscina das 8h às 20h. Não fumar nos quartos."
                  onChange={(e) => set('house_rules', e.target.value)}
                />
              </label>
              <p className="mono-label">mude a versão quando alterar as regras · cada assinatura guarda o hash do texto aceito</p>
            </section>

            <section className="card-luxury space-y-3 p-5 sm:p-6">
              <SectionHead icon={FileSignature} title="Termos que o hóspede assina" />
              <div className="max-h-72 overflow-y-auto whitespace-pre-line rounded-[16px] border border-bone-200 bg-bone-100 px-4 py-3.5 text-[13px] leading-relaxed text-ink-600">
                {terms}
              </div>
              {dirty && <p className="mono-label">salve para atualizar a prévia</p>}
            </section>
          </fieldset>
        )}

        {!loading && !canEdit && (
          <p className="mono-label inline-flex items-center gap-1.5">
            <ShieldCheck size={12} strokeWidth={1.5} />
            só gerente ou proprietário altera
          </p>
        )}
      </div>
    </div>
  )
}

function SectionHead({ icon: Icon, title }: { icon: typeof IdCard; title: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sage-500/10 text-sage-600">
        <Icon size={16} strokeWidth={1.5} />
      </span>
      <h2 className="font-display text-[20px] leading-tight text-ink-700">{title}</h2>
    </div>
  )
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-3 rounded-[14px] border px-3.5 py-3 transition-colors duration-mh-fast', checked ? 'border-sage-500/30 bg-sage-500/[0.07]' : 'border-bone-200')}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-clay-500" />
      <span>
        <span className="block text-sm font-medium text-ink-700">{label}</span>
        {hint && <span className="block text-[12px] text-ink-400">{hint}</span>}
      </span>
    </label>
  )
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn('rounded-full border px-3 py-1.5 text-xs transition-colors duration-mh-fast', active ? 'border-sage-500/40 bg-sage-500/10 text-ink-700' : 'border-bone-300 text-ink-400 hover:text-ink-700')}
    >
      {children}
    </button>
  )
}
