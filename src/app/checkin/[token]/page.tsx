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
 */

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import {
  CheckCircle2, AlertCircle, ChevronRight, ChevronLeft, Loader2,
  User, MapPin, Plane, Users, ShieldCheck,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Logo } from '@/components/brand/Logo'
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
      setSubmitError('Você precisa aceitar os termos e a política de privacidade')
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
    if (!r?.ok) { setSubmitError(r?.error ?? 'Erro ao enviar'); return }
    setSubmitted(true)
  }

  const addCompanion = () => setForm({ ...form, companions: [...form.companions, { full_name: '', document_number: '' }] })
  const updateCompanion = (idx: number, patch: Partial<{ full_name: string; document_number: string }>) =>
    setForm({ ...form, companions: form.companions.map((c, i) => i === idx ? { ...c, ...patch } : c) })
  const removeCompanion = (idx: number) =>
    setForm({ ...form, companions: form.companions.filter((_, i) => i !== idx) })

  if (loading) {
    return (
      <div className="min-h-screen bg-bone-50 flex items-center justify-center p-6">
        <div className="flex items-center gap-2 text-ink-500">
          <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
          <span className="text-sm">Verificando link…</span>
        </div>
      </div>
    )
  }

  if (!validation?.ok) {
    return (
      <div className="min-h-screen bg-bone-50 flex items-center justify-center p-6">
        <div className="card-luxury p-8 max-w-md w-full text-center">
          <AlertCircle size={32} strokeWidth={1.5} className="text-clay-500 mx-auto mb-3" />
          <h1 className="font-display text-xl text-ink-700 mb-2">Link inválido ou expirado</h1>
          <p className="text-sm text-ink-500">
            {validation?.error === 'expired' ? 'Esse link já expirou. Entre em contato com a recepção do hotel para receber um novo.' :
             validation?.error === 'invalid_token' ? 'Esse link não é válido. Verifique se você abriu o link mais recente do email.' :
             'Não foi possível abrir esse link. Tente novamente ou contate a recepção.'}
          </p>
        </div>
      </div>
    )
  }

  if (submitted) {
    return (
      <div className="min-h-screen bg-bone-50 flex items-center justify-center p-6">
        <div className="card-luxury p-8 max-w-md w-full text-center">
          <div className="w-14 h-14 mx-auto rounded-full bg-sage-100 flex items-center justify-center mb-4">
            <CheckCircle2 size={32} strokeWidth={1.5} className="text-sage-600" />
          </div>
          <h1 className="font-display text-xl text-ink-700 mb-2">Pré-check-in concluído</h1>
          <p className="text-sm text-ink-500 mb-4">
            Recebemos seus dados, {form.full_name.split(' ')[0]}. A recepção vai revisar e te aguarda em <strong className="text-ink-700">{validation.check_in_date && formatDateBR(validation.check_in_date)}</strong>.
          </p>
          <p className="text-xs text-ink-400">
            Apresente um documento com foto na chegada. Boa viagem.
          </p>
        </div>
      </div>
    )
  }

  const r = validation

  return (
    <div className="min-h-screen bg-bone-50">
      {/* Header */}
      <header className="border-b border-bone-200 bg-bone-50">
        <div className="max-w-2xl mx-auto px-6 py-4 flex items-center justify-between">
          <Logo size={28} variant="primary" />
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wider text-ink-400">Pré-check-in</div>
            <div className="text-xs text-ink-700 font-medium">{r.property_name}</div>
          </div>
        </div>
      </header>

      <div className="max-w-2xl mx-auto px-6 py-8 space-y-6">
        {/* Reserva info */}
        <div className="card-luxury p-5">
          <div className="text-[11px] uppercase tracking-wider text-ink-400 mb-1">Sua reserva</div>
          <h1 className="font-display text-xl text-ink-700 mb-2">
            {r.guest_name_hint ?? 'Seu nome'}
          </h1>
          <div className="flex items-center gap-3 text-xs text-ink-500 flex-wrap">
            {r.reservation_code && <span className="font-mono">{r.reservation_code}</span>}
            {r.check_in_date && r.check_out_date && (
              <>
                <span>·</span>
                <span>{formatDateBR(r.check_in_date)} → {formatDateBR(r.check_out_date)}</span>
              </>
            )}
            {r.nights !== undefined && (
              <>
                <span>·</span>
                <span>{r.nights} {r.nights === 1 ? 'noite' : 'noites'}</span>
              </>
            )}
          </div>
        </div>

        {/* Stepper */}
        <div className="flex items-center gap-2">
          {[1, 2, 3].map(s => (
            <div key={s} className="flex-1">
              <div className={cn(
                'h-1 rounded-full transition-colors',
                s <= step ? 'bg-ink-700' : 'bg-bone-200'
              )} />
              <div className="text-[10px] uppercase tracking-wider text-ink-400 mt-1.5">
                {s === 1 && 'Dados pessoais'}
                {s === 2 && 'Endereço e viagem'}
                {s === 3 && 'Acompanhantes e termos'}
              </div>
            </div>
          ))}
        </div>

        {/* Step 1 — Dados pessoais */}
        {step === 1 && (
          <div className="card-luxury p-5 space-y-4">
            <div className="flex items-center gap-2 mb-2">
              <User size={16} strokeWidth={1.5} className="text-ink-500" />
              <h2 className="font-display text-base text-ink-700">Dados pessoais</h2>
            </div>
            <Field label="Nome completo *">
              <input className="input" value={form.full_name}
                onChange={e => setForm({ ...form, full_name: e.target.value })} />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Tipo de doc.">
                <select className="input" value={form.document_type}
                  onChange={e => setForm({ ...form, document_type: e.target.value })}>
                  <option value="cpf">CPF</option>
                  <option value="rg">RG</option>
                  <option value="passport">Passaporte</option>
                  <option value="foreign_id">Doc estrangeiro</option>
                </select>
              </Field>
              <Field label="Número *">
                <input className="input" value={form.document_number}
                  onChange={e => setForm({ ...form, document_number: e.target.value })} />
              </Field>
              <Field label="País">
                <input className="input" value={form.document_country}
                  onChange={e => setForm({ ...form, document_country: e.target.value.toUpperCase() })}
                  maxLength={2} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Data de nascimento">
                <input type="date" className="input" value={form.date_of_birth}
                  onChange={e => setForm({ ...form, date_of_birth: e.target.value })} />
              </Field>
              <Field label="Nacionalidade">
                <input className="input" value={form.nationality} maxLength={2}
                  onChange={e => setForm({ ...form, nationality: e.target.value.toUpperCase() })} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Email">
                <input type="email" className="input" value={form.email}
                  onChange={e => setForm({ ...form, email: e.target.value })} />
              </Field>
              <Field label="Telefone">
                <input type="tel" className="input" value={form.phone}
                  onChange={e => setForm({ ...form, phone: e.target.value })} />
              </Field>
            </div>

            <div className="flex justify-end pt-2">
              <button onClick={() => setStep(2)}
                disabled={!form.full_name.trim() || !form.document_number.trim()}
                className="cc-btn-primary disabled:opacity-50">
                Continuar <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {/* Step 2 — Endereço e viagem */}
        {step === 2 && (
          <div className="card-luxury p-5 space-y-4">
            <div className="flex items-center gap-2 mb-2">
              <MapPin size={16} strokeWidth={1.5} className="text-ink-500" />
              <h2 className="font-display text-base text-ink-700">Endereço e viagem</h2>
            </div>
            <Field label="Endereço">
              <input className="input" value={form.address}
                onChange={e => setForm({ ...form, address: e.target.value })}
                placeholder="Rua, número, complemento" />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Cidade">
                <input className="input" value={form.city}
                  onChange={e => setForm({ ...form, city: e.target.value })} />
              </Field>
              <Field label="Estado">
                <input className="input" value={form.state}
                  onChange={e => setForm({ ...form, state: e.target.value.toUpperCase() })}
                  maxLength={2} />
              </Field>
              <Field label="CEP">
                <input className="input" value={form.zip_code}
                  onChange={e => setForm({ ...form, zip_code: e.target.value })} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-bone-100">
              <Field label="Cidade de origem">
                <input className="input" value={form.travel_origin_city}
                  onChange={e => setForm({ ...form, travel_origin_city: e.target.value })}
                  placeholder="De onde vem?" />
              </Field>
              <Field label="Hora prevista de chegada">
                <input type="time" className="input" value={form.arrival_time_estimate}
                  onChange={e => setForm({ ...form, arrival_time_estimate: e.target.value })} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Motivo da viagem">
                <select className="input" value={form.travel_purpose}
                  onChange={e => setForm({ ...form, travel_purpose: e.target.value })}>
                  <option value="leisure">Lazer</option>
                  <option value="business">Trabalho</option>
                  <option value="event">Evento</option>
                  <option value="health">Saúde</option>
                  <option value="other">Outro</option>
                </select>
              </Field>
              <Field label="Como vai chegar?">
                <select className="input" value={form.transport_means}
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

            <div className="flex justify-between pt-2">
              <button onClick={() => setStep(1)} className="cc-btn-ghost">
                <ChevronLeft size={14} strokeWidth={1.5} /> Voltar
              </button>
              <button onClick={() => setStep(3)} className="cc-btn-primary">
                Continuar <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {/* Step 3 — Acompanhantes + termos */}
        {step === 3 && (
          <div className="card-luxury p-5 space-y-4">
            <div className="flex items-center gap-2 mb-2">
              <Users size={16} strokeWidth={1.5} className="text-ink-500" />
              <h2 className="font-display text-base text-ink-700">Acompanhantes</h2>
            </div>
            {form.companions.length === 0 ? (
              <p className="text-xs text-ink-400">Vai sozinho? Pode pular esta etapa.</p>
            ) : (
              <div className="space-y-2">
                {form.companions.map((c, i) => (
                  <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
                    <Field label={`Acompanhante ${i + 1} — nome`}>
                      <input className="input" value={c.full_name}
                        onChange={e => updateCompanion(i, { full_name: e.target.value })} />
                    </Field>
                    <Field label="Documento">
                      <input className="input" value={c.document_number}
                        onChange={e => updateCompanion(i, { document_number: e.target.value })} />
                    </Field>
                    <button onClick={() => removeCompanion(i)}
                      className="text-xs text-clay-600 hover:underline pb-2.5">remover</button>
                  </div>
                ))}
              </div>
            )}
            <button onClick={addCompanion}
              className="text-xs text-sage-600 hover:underline">+ Adicionar acompanhante</button>

            <div className="pt-4 border-t border-bone-100 space-y-3">
              <div className="flex items-center gap-2 mb-1">
                <ShieldCheck size={16} strokeWidth={1.5} className="text-ink-500" />
                <h2 className="font-display text-base text-ink-700">Termos e privacidade</h2>
              </div>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={form.terms_accepted}
                  onChange={e => setForm({ ...form, terms_accepted: e.target.checked })}
                  className="mt-0.5 rounded border-bone-300 text-sage-500 focus:ring-sage-400" />
                <span className="text-xs text-ink-600">
                  Aceito os termos e regras da casa do hotel.
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={form.privacy_accepted}
                  onChange={e => setForm({ ...form, privacy_accepted: e.target.checked })}
                  className="mt-0.5 rounded border-bone-300 text-sage-500 focus:ring-sage-400" />
                <span className="text-xs text-ink-600">
                  Concordo com o uso dos meus dados conforme a política de privacidade (LGPD).
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={form.marketing_opt_in}
                  onChange={e => setForm({ ...form, marketing_opt_in: e.target.checked })}
                  className="mt-0.5 rounded border-bone-300 text-sage-500 focus:ring-sage-400" />
                <span className="text-xs text-ink-600">
                  Quero receber ofertas e novidades por email/whatsapp (opcional).
                </span>
              </label>
            </div>

            {submitError && (
              <div className="p-3 rounded-xl bg-clay-50 border border-clay-200 text-xs text-clay-700">
                {submitError}
              </div>
            )}

            <div className="flex justify-between pt-2">
              <button onClick={() => setStep(2)} className="cc-btn-ghost">
                <ChevronLeft size={14} strokeWidth={1.5} /> Voltar
              </button>
              <button onClick={submit}
                disabled={submitting || !form.terms_accepted || !form.privacy_accepted}
                className="cc-btn-primary disabled:opacity-50">
                <CheckCircle2 size={14} strokeWidth={1.5} />
                {submitting ? 'Enviando…' : 'Concluir pré-check-in'}
              </button>
            </div>
          </div>
        )}

        <div className="text-center text-[11px] text-ink-400 pt-4">
          Mobius Hotel · sistema de gestão hoteleira
        </div>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-[10px] uppercase tracking-wider text-ink-400 block mb-1">{label}</label>
      {children}
    </div>
  )
}
