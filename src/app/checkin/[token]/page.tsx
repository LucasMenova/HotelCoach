'use client'

/**
 * Pré-check-in público — guest-facing.
 *
 * URL: /checkin/[token] · acessível sem auth (o token é a credencial).
 * Backend: validate_pre_checkin_token + submit_pre_checkin (já existem).
 *
 * Fluxo:
 *   1. Validate token → mostra info da reserva (nome, datas, hotel)
 *   2. Formulário em 3 etapas:
 *      a. Dados pessoais (nome, doc, nascimento, email/phone)
 *      b. Endereço + viagem (cidade origem, motivo, horário previsto)
 *      c. Acompanhantes + termos
 *   3. Submit → confirmação visual
 *
 * Sem login. Sem cookie. Token vale 7 dias após gerado (gerente pode
 * reenviar).
 *
 * Visual (Mobius Hotel · Design System v3): etapas em vidro, stepper com
 * progresso animado (verdigris concluído, ember na etapa atual), inputs a
 * 16px no celular e rolagem de volta ao stepper ao trocar de etapa.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import {
  CheckCircle2, AlertCircle, ChevronRight, ChevronLeft, Loader2,
  User, MapPin, Plane, Users, ShieldCheck, Check, ArrowRight, Plus, Trash2,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Logo } from '@/components/layout/Logo'
import { Reveal } from '@/components/fx/Motion'
import { cn } from '@/lib/utils'

type ValidateResult = {
  ok: boolean
  token?: string
  reservation_id?: string
  reservation_code?: string
  property_name?: string
  guest_name_hint?: string
  check_in_date?: string
  check_out_date?: string
  nights?: number
  adults?: number
  children?: number
  already_used?: boolean
  error?: string
}

type FormState = {
  full_name: string
  document_type: string
  document_number: string
  document_country: string
  date_of_birth: string
  nationality: string
  gender: string
  profession: string
  email: string
  phone: string
  address: string
  city: string
  state: string
  country: string
  zip_code: string
  arrival_time_estimate: string
  travel_purpose: string
  travel_origin_city: string
  transport_means: string
  companions: { full_name: string; document_number: string }[]
  marketing_opt_in: boolean
  terms_accepted: boolean
  privacy_accepted: boolean
}

const emptyForm: FormState = {
  full_name: '', document_type: 'cpf', document_number: '', document_country: 'BR',
  date_of_birth: '', nationality: 'BR', gender: '', profession: '',
  email: '', phone: '',
  address: '', city: '', state: '', country: 'BR', zip_code: '',
  arrival_time_estimate: '15:00', travel_purpose: 'leisure', travel_origin_city: '',
  transport_means: 'car',
  companions: [],
  marketing_opt_in: false,
  terms_accepted: false,
  privacy_accepted: false,
}

const STEPS = [
  { short: 'Dados', label: 'Dados pessoais' },
  { short: 'Viagem', label: 'Endereço e viagem' },
  { short: 'Termos', label: 'Acompanhantes e termos' },
] as const

function formatDateBR(d: string): string {
  if (!d) return '—'
  const [y, m, day] = d.split('-').map(Number)
  return `${String(day).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
}

export default function PublicCheckinPage() {
  const params = useParams()
  const token = String(params?.token ?? '')

  const [loading, setLoading] = useState(true)
  const [validation, setValidation] = useState<ValidateResult | null>(null)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const stepperRef = useRef<HTMLDivElement>(null)

  // Troca de etapa: no celular o botão "Continuar" fica no fim do card —
  // volta a rolagem até o stepper pra nova etapa começar visível.
  const goStep = (s: 1 | 2 | 3) => {
    setStep(s)
    requestAnimationFrame(() => {
      const el = stepperRef.current
      if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  const validate = useCallback(async () => {
    if (!token) return
    setLoading(true)
    const { data, error } = await supabase.rpc('validate_pre_checkin_token', { p_token: token })
    setLoading(false)
    if (error) {
      setValidation({ ok: false, error: error.message })
      return
    }
    setValidation(data as ValidateResult)

    // Pré-popula nome se o sistema souber
    const r = data as ValidateResult
    if (r?.ok && r.guest_name_hint) {
      setForm(f => ({ ...f, full_name: r.guest_name_hint! }))
    }
  }, [token])

  useEffect(() => { validate() }, [validate])

  const submit = async () => {
    if (!form.terms_accepted || !form.privacy_accepted) {
      setSubmitError('Aceite os termos e a política de privacidade.')
      return
    }
    setSubmitting(true)
    setSubmitError(null)
    const payload = {
      full_name: form.full_name,
      document_type: form.document_type,
      document_number: form.document_number,
      document_country: form.document_country,
      date_of_birth: form.date_of_birth || null,
      nationality: form.nationality,
      gender: form.gender || null,
      profession: form.profession || null,
      email: form.email || null,
      phone: form.phone || null,
      address: form.address || null,
      city: form.city || null,
      state: form.state || null,
      country: form.country,
      zip_code: form.zip_code || null,
      arrival_time_estimate: form.arrival_time_estimate || null,
      travel_purpose: form.travel_purpose || null,
      travel_origin_city: form.travel_origin_city || null,
      transport_means: form.transport_means || null,
      companions: form.companions,
      terms_accepted_at: form.terms_accepted ? new Date().toISOString() : null,
      privacy_accepted_at: form.privacy_accepted ? new Date().toISOString() : null,
      marketing_opt_in: form.marketing_opt_in,
    }
    const { data, error } = await supabase.rpc('submit_pre_checkin', { p_token: token, p_payload: payload })
    setSubmitting(false)
    if (error) { setSubmitError(error.message); return }
    const r = data as { ok: boolean; error?: string } | null
    if (!r?.ok) { setSubmitError(r?.error ?? 'Não foi possível enviar. Tente de novo em um momento.'); return }
    setSubmitted(true)
  }

  const addCompanion = () => setForm({ ...form, companions: [...form.companions, { full_name: '', document_number: '' }] })
  const updateCompanion = (idx: number, patch: Partial<{ full_name: string; document_number: string }>) =>
    setForm({ ...form, companions: form.companions.map((c, i) => i === idx ? { ...c, ...patch } : c) })
  const removeCompanion = (idx: number) =>
    setForm({ ...form, companions: form.companions.filter((_, i) => i !== idx) })

  if (loading) {
    return (
      <Shell>
        <div role="status" className="mx-auto max-w-2xl space-y-4">
          <div className="card-luxury p-6 space-y-3">
            <div className="h-3 w-24 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="h-8 w-2/3 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="h-3 w-1/2 rounded-full bg-ink-700/5 skeleton-shimmer" />
          </div>
          <p className="mono-label inline-flex w-full items-center justify-center gap-2">
            <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
            Verificando link…
          </p>
        </div>
      </Shell>
    )
  }

  if (!validation?.ok) {
    const code = validation?.error === 'expired' || validation?.error === 'invalid_token' ? validation.error : 'indisponivel'
    return (
      <Shell>
        <Reveal className="mx-auto max-w-md">
          <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center">
            <span className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-status-alert-soft ring-1 ring-inset ring-status-alert-border">
              <AlertCircle size={22} strokeWidth={1.5} className="text-status-alert-text" />
            </span>
            <p className="kicker mb-2">Pré-check-in</p>
            <h1 className="font-display text-[28px] leading-tight text-ink-700">Link inválido ou expirado.</h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-400">
              {validation?.error === 'expired' ? 'Esse link já expirou. Fale com a recepção do hotel para receber um novo.' :
               validation?.error === 'invalid_token' ? 'Esse link não é válido. Confira se abriu o link mais recente do email.' :
               'Não foi possível abrir esse link. Tente de novo em um momento ou fale com a recepção.'}
            </p>
            <p className="mono-label mt-5">código · {code}</p>
          </div>
        </Reveal>
      </Shell>
    )
  }

  if (submitted) {
    return (
      <Shell propertyName={validation.property_name}>
        <Reveal className="mx-auto max-w-md">
          <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center sm:p-10">
            <span className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-full bg-sage-500/10 ring-1 ring-inset ring-sage-500/20 animate-scale-in">
              <CheckCircle2 size={28} strokeWidth={1.5} className="text-sage-600" />
            </span>
            <p className="kicker mb-2">Pré-check-in</p>
            <h1 className="font-display text-[32px] leading-tight text-ink-700">Pré-check-in concluído.</h1>
            <p className="mt-3 text-sm leading-relaxed text-ink-400">
              Recebemos seus dados, {form.full_name.split(' ')[0]}. A recepção revisa e espera você em{' '}
              <strong className="font-medium text-ink-700">{validation.check_in_date && formatDateBR(validation.check_in_date)}</strong>.
            </p>
            <p className="mono-label mt-6">Leve um documento com foto · boa viagem</p>
          </div>
        </Reveal>
      </Shell>
    )
  }

  const r = validation
  const firstName = r.guest_name_hint?.split(' ')[0]
  const inputCls = 'input text-base sm:text-sm'

  return (
    <Shell propertyName={r.property_name}>
      <div className="mx-auto max-w-2xl space-y-5">
        {/* Reserva */}
        <Reveal>
          <div className="glass-strong liquid-edge rounded-[28px] p-6 sm:p-7">
            <p className="kicker mb-2">Sua reserva</p>
            <h1 className="font-display text-[30px] leading-[1.05] tracking-[-0.02em] text-ink-700 sm:text-[38px]">
              {firstName ? `Olá, ${firstName}.` : 'Bem-vindo.'}
            </h1>
            {r.check_in_date && r.check_out_date && (
              <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-[18px] border border-bone-200 bg-bone-100 p-4">
                <div>
                  <p className="mono-label">Entrada</p>
                  <p className="mt-1 font-display text-[20px] leading-tight text-ink-700 sm:text-[24px]">{formatDateBR(r.check_in_date)}</p>
                </div>
                <div className="flex flex-col items-center gap-1 text-ink-300">
                  {r.nights !== undefined && (
                    <span className="whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.08em] text-ink-400">
                      {r.nights} {r.nights === 1 ? 'noite' : 'noites'}
                    </span>
                  )}
                  <ArrowRight size={16} strokeWidth={1.5} />
                </div>
                <div className="text-right">
                  <p className="mono-label">Saída</p>
                  <p className="mt-1 font-display text-[20px] leading-tight text-ink-700 sm:text-[24px]">{formatDateBR(r.check_out_date)}</p>
                </div>
              </div>
            )}
            {r.reservation_code && <p className="mono-label mt-3">reserva · {r.reservation_code}</p>}
          </div>
        </Reveal>

        {/* Stepper */}
        <div ref={stepperRef} className="scroll-mt-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="mono-label">Etapa {step} de {STEPS.length}</span>
            <span className="mono-label hidden sm:inline">{STEPS[step - 1].label}</span>
          </div>
          <ol className="grid grid-cols-3 gap-2">
            {STEPS.map((st, i) => {
              const n = i + 1
              const done = n < step
              const current = n === step
              return (
                <li key={st.label}>
                  <div className="relative h-1 overflow-hidden rounded-full bg-ink-700/10 dark:bg-bone-100/10">
                    <div
                      className={cn(
                        'absolute inset-y-0 left-0 rounded-full transition-[width,background-color] duration-mh-slow ease-mh',
                        current ? 'bg-clay-400' : 'bg-sage-500',
                      )}
                      style={{ width: n <= step ? '100%' : '0%' }}
                    />
                  </div>
                  <div className="mt-2 flex items-center gap-1.5">
                    <span
                      className={cn(
                        'flex h-4 w-4 shrink-0 items-center justify-center rounded-full font-mono text-[9px] transition-colors duration-mh-base',
                        done ? 'bg-sage-500/15 text-sage-600' : current ? 'text-clay-500' : 'text-ink-300',
                      )}
                    >
                      {done ? <Check size={10} strokeWidth={1.5} /> : `0${n}`}
                    </span>
                    <span className={cn('text-[11px] leading-tight', n <= step ? 'text-ink-700' : 'text-ink-300')}>
                      <span className="sm:hidden">{st.short}</span>
                      <span className="hidden sm:inline">{st.label}</span>
                    </span>
                  </div>
                </li>
              )
            })}
          </ol>
        </div>

        {/* Step 1 — Dados pessoais */}
        {step === 1 && (
          <section className="card-luxury p-5 sm:p-6 space-y-4">
            <StepHeader icon={User} title="Dados pessoais" />
            <Field label="Nome completo *">
              <input className={inputCls} value={form.full_name} autoComplete="name"
                onChange={e => setForm({ ...form, full_name: e.target.value })} />
            </Field>
            <div className="grid grid-flow-row-dense grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Tipo de doc.">
                <select className={inputCls} value={form.document_type}
                  onChange={e => setForm({ ...form, document_type: e.target.value })}>
                  <option value="cpf">CPF</option>
                  <option value="rg">RG</option>
                  <option value="passport">Passaporte</option>
                  <option value="foreign_id">Doc estrangeiro</option>
                </select>
              </Field>
              <div className="col-span-2 sm:col-span-1">
                <Field label="Número *">
                  <input className={inputCls} value={form.document_number}
                    onChange={e => setForm({ ...form, document_number: e.target.value })} />
                </Field>
              </div>
              <Field label="País">
                <input className={inputCls} value={form.document_country}
                  onChange={e => setForm({ ...form, document_country: e.target.value.toUpperCase() })}
                  maxLength={2} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Data de nascimento">
                <input type="date" className={inputCls} value={form.date_of_birth}
                  onChange={e => setForm({ ...form, date_of_birth: e.target.value })} />
              </Field>
              <Field label="Nacionalidade">
                <input className={inputCls} value={form.nationality} maxLength={2}
                  onChange={e => setForm({ ...form, nationality: e.target.value.toUpperCase() })} />
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Email">
                <input type="email" className={inputCls} value={form.email} autoComplete="email"
                  onChange={e => setForm({ ...form, email: e.target.value })} />
              </Field>
              <Field label="Telefone">
                <input type="tel" className={inputCls} value={form.phone} autoComplete="tel"
                  onChange={e => setForm({ ...form, phone: e.target.value })} />
              </Field>
            </div>

            <div className="flex justify-end pt-2">
              <button onClick={() => goStep(2)}
                disabled={!form.full_name.trim() || !form.document_number.trim()}
                className="cc-btn-primary w-full sm:w-auto">
                Continuar <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </section>
        )}

        {/* Step 2 — Endereço e viagem */}
        {step === 2 && (
          <section className="card-luxury p-5 sm:p-6 space-y-4">
            <StepHeader icon={MapPin} title="Endereço" />
            <Field label="Endereço">
              <input className={inputCls} value={form.address} autoComplete="street-address"
                onChange={e => setForm({ ...form, address: e.target.value })}
                placeholder="Rua, número, complemento" />
            </Field>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="col-span-2 sm:col-span-1">
                <Field label="Cidade">
                  <input className={inputCls} value={form.city} autoComplete="address-level2"
                    onChange={e => setForm({ ...form, city: e.target.value })} />
                </Field>
              </div>
              <Field label="Estado">
                <input className={inputCls} value={form.state} autoComplete="address-level1"
                  onChange={e => setForm({ ...form, state: e.target.value.toUpperCase() })}
                  maxLength={2} />
              </Field>
              <Field label="CEP">
                <input className={inputCls} value={form.zip_code} inputMode="numeric" autoComplete="postal-code"
                  onChange={e => setForm({ ...form, zip_code: e.target.value })} />
              </Field>
            </div>

            <div className="cc-rule !my-2" />
            <StepHeader icon={Plane} title="Viagem" />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Cidade de origem">
                <input className={inputCls} value={form.travel_origin_city}
                  onChange={e => setForm({ ...form, travel_origin_city: e.target.value })}
                  placeholder="De onde vem?" />
              </Field>
              <Field label="Hora prevista de chegada">
                <input type="time" className={inputCls} value={form.arrival_time_estimate}
                  onChange={e => setForm({ ...form, arrival_time_estimate: e.target.value })} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Motivo da viagem">
                <select className={inputCls} value={form.travel_purpose}
                  onChange={e => setForm({ ...form, travel_purpose: e.target.value })}>
                  <option value="leisure">Lazer</option>
                  <option value="business">Trabalho</option>
                  <option value="event">Evento</option>
                  <option value="health">Saúde</option>
                  <option value="other">Outro</option>
                </select>
              </Field>
              <Field label="Como vai chegar?">
                <select className={inputCls} value={form.transport_means}
                  onChange={e => setForm({ ...form, transport_means: e.target.value })}>
                  <option value="car">Carro próprio</option>
                  <option value="rental">Carro alugado</option>
                  <option value="rideshare">Uber/táxi</option>
                  <option value="bus">Ônibus</option>
                  <option value="plane">Avião + transfer</option>
                  <option value="other">Outro</option>
                </select>
              </Field>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <button onClick={() => goStep(1)} className="cc-btn-ghost">
                <ChevronLeft size={14} strokeWidth={1.5} /> Voltar
              </button>
              <button onClick={() => goStep(3)} className="cc-btn-primary">
                Continuar <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </section>
        )}

        {/* Step 3 — Acompanhantes + termos */}
        {step === 3 && (
          <section className="card-luxury p-5 sm:p-6 space-y-4">
            <StepHeader icon={Users} title="Acompanhantes" />
            {form.companions.length === 0 ? (
              <p className="text-sm text-ink-400">Viaja sozinho? Pode pular esta parte.</p>
            ) : (
              <div className="space-y-2.5">
                {form.companions.map((c, i) => (
                  <div key={i} className="rounded-[16px] border border-bone-200 bg-bone-100 p-3.5 animate-scale-in">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="mono-label">Acompanhante {String(i + 1).padStart(2, '0')}</span>
                      <button onClick={() => removeCompanion(i)}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] text-ink-400 transition-colors duration-mh-fast hover:bg-status-alert-soft hover:text-status-alert-text">
                        <Trash2 size={12} strokeWidth={1.5} /> Remover
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <Field label="Nome completo">
                        <input className={inputCls} value={c.full_name}
                          onChange={e => updateCompanion(i, { full_name: e.target.value })} />
                      </Field>
                      <Field label="Documento">
                        <input className={inputCls} value={c.document_number}
                          onChange={e => updateCompanion(i, { document_number: e.target.value })} />
                      </Field>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <button onClick={addCompanion} className="cc-btn-secondary !px-4 !py-2 !text-xs">
              <Plus size={14} strokeWidth={1.5} /> Adicionar acompanhante
            </button>

            <div className="cc-rule !my-2" />
            <StepHeader icon={ShieldCheck} title="Termos e privacidade" />
            <div className="space-y-2">
              <CheckRow checked={form.terms_accepted}
                onChange={v => setForm({ ...form, terms_accepted: v })}>
                Aceito os termos e as regras da casa do hotel.
              </CheckRow>
              <CheckRow checked={form.privacy_accepted}
                onChange={v => setForm({ ...form, privacy_accepted: v })}>
                Concordo com o uso dos meus dados conforme a política de privacidade (LGPD).
              </CheckRow>
              <CheckRow checked={form.marketing_opt_in}
                onChange={v => setForm({ ...form, marketing_opt_in: v })}>
                Quero receber ofertas e novidades por email ou WhatsApp <span className="text-ink-400">(opcional)</span>
              </CheckRow>
            </div>

            {submitError && (
              <div role="alert" className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text animate-scale-in">
                {submitError}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-2">
              <button onClick={() => goStep(2)} className="cc-btn-ghost">
                <ChevronLeft size={14} strokeWidth={1.5} /> Voltar
              </button>
              <button onClick={submit}
                disabled={submitting || !form.terms_accepted || !form.privacy_accepted}
                className="cc-btn-primary">
                {submitting
                  ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                  : <CheckCircle2 size={14} strokeWidth={1.5} />}
                {submitting ? 'Enviando…' : 'Concluir pré-check-in'}
              </button>
            </div>
          </section>
        )}
      </div>
    </Shell>
  )
}

function Shell({ children, propertyName }: { children: React.ReactNode; propertyName?: string }) {
  return (
    <div className="relative min-h-screen pb-12">
      <header className="mh-topbar">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-4 px-5 py-3.5 sm:px-6">
          <Logo size="sm" animated />
          <div className="min-w-0 text-right">
            <p className="kicker">Pré-check-in</p>
            {propertyName && <p className="truncate text-xs font-medium text-ink-700">{propertyName}</p>}
          </div>
        </div>
      </header>
      <div className="px-4 pt-8 sm:px-6">{children}</div>
      <p className="mono-label mx-auto mt-12 max-w-2xl px-4 text-center">
        Mobius Hotel · seus dados seguem a LGPD
      </p>
    </div>
  )
}

function StepHeader({ icon: Icon, title }: { icon: typeof User; title: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sage-500/10 text-sage-600">
        <Icon size={16} strokeWidth={1.5} />
      </span>
      <h2 className="font-display text-[20px] leading-tight text-ink-700">{title}</h2>
    </div>
  )
}

function CheckRow({
  checked, onChange, children,
}: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-3 rounded-[14px] border px-3.5 py-3 transition-colors duration-mh-fast',
        checked
          ? 'border-sage-500/30 bg-sage-500/[0.07]'
          : 'border-bone-200 hover:bg-ink-700/[0.03] dark:hover:bg-bone-100/[0.04]',
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-clay-500"
      />
      <span className="text-sm leading-snug text-ink-700">{children}</span>
    </label>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="cc-label">{label}</span>
      {children}
    </label>
  )
}
