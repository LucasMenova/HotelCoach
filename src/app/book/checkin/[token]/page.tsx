'use client'

/**
 * Pre-check-in público — hóspede preenche dados antes de chegar.
 *
 * URL: /book/checkin/[token]
 *
 * Sem auth — middleware libera /book/*. Acesso é via token na URL.
 * RPCs validate_pre_checkin_token + submit_pre_checkin aceitam role anon.
 *
 * Visual (Mobius Hotel · Design System v3): resumo da estadia em vidro com
 * borda líquida, etapas numeradas em vidro e barra de progresso animada
 * calculada a partir do que já foi preenchido. Inputs a 16px no celular
 * (evita o zoom automático do iOS).
 */
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { Logo } from '@/components/layout/Logo'
import { Reveal } from '@/components/fx/Motion'
import {
  CheckCircle2, AlertCircle, Send, Check, ArrowRight, Loader2,
  IdCard, Mail, MapPin, Plane, ShieldCheck, type LucideIcon,
} from 'lucide-react'
import { createBrowserClient } from '@supabase/ssr'
import { cn } from '@/lib/utils'

type ValidateResult =
  | { ok: true; token: string; reservation_id: string; reservation_code: string;
      property_name: string; guest_name_hint: string | null;
      check_in_date: string; check_out_date: string; nights: number;
      adults: number; children: number; already_used: boolean }
  | { ok: false; error: string }

const supabase = createBrowserClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
)

export default function PreCheckinPage() {
  const params = useParams<{ token: string }>()
  const token = params.token

  const [validation, setValidation] = useState<ValidateResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [form, setForm] = useState({
    full_name: '',
    document_type: 'cpf',
    document_number: '',
    date_of_birth: '',
    nationality: 'BR',
    profession: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    state: '',
    country: 'BR',
    zip_code: '',
    travel_purpose: 'tourism',
    travel_origin_city: '',
    arrival_time_estimate: '',
    transport_means: 'car',
    terms_accepted: false,
    privacy_accepted: false,
    marketing_opt_in: false,
  })

  useEffect(() => {
    if (!token) return
    supabase.rpc('validate_pre_checkin_token', { p_token: token })
      .then(({ data, error: rpcErr }) => {
        if (rpcErr) {
          setValidation({ ok: false, error: rpcErr.message })
        } else {
          const v = data as ValidateResult
          setValidation(v)
          if (v.ok && v.guest_name_hint && !form.full_name) {
            setForm(prev => ({ ...prev, full_name: v.guest_name_hint! }))
          }
        }
        setLoading(false)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  const handleSubmit = async () => {
    if (!form.full_name.trim()) { setError('Informe seu nome completo.'); return }
    if (!form.document_number.trim()) { setError('Informe seu documento.'); return }
    if (!form.terms_accepted || !form.privacy_accepted) {
      setError('Aceite os termos e a política de privacidade.'); return
    }

    setSubmitting(true)
    setError(null)
    const now = new Date().toISOString()
    const payload = {
      full_name: form.full_name.trim(),
      document_type: form.document_type,
      document_number: form.document_number.trim(),
      date_of_birth: form.date_of_birth || null,
      nationality: form.nationality || null,
      profession: form.profession || null,
      email: form.email || null,
      phone: form.phone || null,
      address: form.address || null,
      city: form.city || null,
      state: form.state || null,
      country: form.country || 'BR',
      zip_code: form.zip_code || null,
      travel_purpose: form.travel_purpose,
      travel_origin_city: form.travel_origin_city || null,
      arrival_time_estimate: form.arrival_time_estimate || null,
      transport_means: form.transport_means,
      terms_accepted_at: form.terms_accepted ? now : null,
      privacy_accepted_at: form.privacy_accepted ? now : null,
      marketing_opt_in: form.marketing_opt_in,
    }

    const { data, error: rpcErr } = await supabase.rpc('submit_pre_checkin', {
      p_token: token, p_payload: payload,
    })
    setSubmitting(false)
    if (rpcErr) { setError(rpcErr.message); return }
    const result = data as { ok: boolean; error?: string }
    if (!result.ok) { setError(result.error ?? 'Não foi possível enviar. Tente de novo em um momento.'); return }
    setSubmitted(true)
  }

  if (loading) {
    return (
      <PageShell>
        <div role="status" className="mx-auto max-w-2xl space-y-4">
          <div className="card-luxury p-6 space-y-3">
            <div className="h-3 w-24 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="h-8 w-2/3 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="h-16 w-full rounded-[18px] bg-ink-700/5 skeleton-shimmer" />
          </div>
          <div className="card-luxury h-44 bg-ink-700/[0.02]" />
          <p className="mono-label text-center">Validando link…</p>
        </div>
      </PageShell>
    )
  }

  if (!validation || validation.ok === false) {
    const code = validation?.error === 'invalid_token' || validation?.error === 'expired' ? validation.error : 'indisponivel'
    const errMsg =
      validation?.error === 'invalid_token' ? 'Link inválido ou expirado.'
      : validation?.error === 'expired' ? 'Este link expirou. Peça um novo à recepção.'
      : 'Não foi possível abrir o check-in. Tente de novo em um momento.'
    return (
      <PageShell>
        <Reveal className="mx-auto max-w-md">
          <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center">
            <span className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-status-alert-soft ring-1 ring-inset ring-status-alert-border">
              <AlertCircle size={22} strokeWidth={1.5} className="text-status-alert-text" />
            </span>
            <p className="kicker mb-2">Pré-check-in</p>
            <h1 className="font-display text-[28px] leading-tight text-ink-700">Não foi possível abrir.</h1>
            <p className="mt-2 text-sm text-ink-400">{errMsg}</p>
            <p className="mono-label mt-5">código · {code}</p>
          </div>
        </Reveal>
      </PageShell>
    )
  }

  if (submitted) {
    return (
      <PageShell propertyName={validation.property_name}>
        <Reveal className="mx-auto max-w-md">
          <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center sm:p-10">
            <span className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-full bg-sage-500/10 ring-1 ring-inset ring-sage-500/20 animate-scale-in">
              <CheckCircle2 size={28} strokeWidth={1.5} className="text-sage-600" />
            </span>
            <p className="kicker mb-2">Pré-check-in</p>
            <h1 className="font-display text-[32px] leading-tight text-ink-700">Check-in adiantado.</h1>
            <p className="mt-3 text-sm text-ink-400">
              Recebemos seus dados, {form.full_name.split(' ')[0]}.
            </p>
            <p className="text-sm text-ink-400">
              Nos vemos em {parseLocalDate(validation.check_in_date).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' })}.
            </p>
            <p className="mono-label mt-6">reserva · {validation.reservation_code}</p>
          </div>
        </Reveal>
      </PageShell>
    )
  }

  const steps: { title: string; icon: LucideIcon; done: boolean }[] = [
    { title: 'Identificação', icon: IdCard, done: !!(form.full_name.trim() && form.document_number.trim()) },
    { title: 'Contato', icon: Mail, done: !!(form.email.trim() || form.phone.trim()) },
    { title: 'Endereço', icon: MapPin, done: !!(form.address.trim() || form.city.trim()) },
    { title: 'Sua viagem', icon: Plane, done: !!(form.travel_origin_city.trim() || form.arrival_time_estimate.trim()) },
    { title: 'Aceites', icon: ShieldCheck, done: form.terms_accepted && form.privacy_accepted },
  ]
  const doneCount = steps.filter(st => st.done).length
  const pct = Math.round((doneCount / steps.length) * 100)
  const firstName = validation.guest_name_hint?.split(' ')[0]
  const checkIn = parseLocalDate(validation.check_in_date)
  const checkOut = parseLocalDate(validation.check_out_date)
  const inputCls = 'input text-base sm:text-sm'

  return (
    <PageShell propertyName={validation.property_name}>
      <div className="mx-auto max-w-2xl space-y-4">
        {/* Resumo da estadia */}
        <Reveal>
          <div className="glass-strong liquid-edge rounded-[28px] p-6 sm:p-7">
            <p className="kicker mb-2">Sua reserva</p>
            <h1 className="font-display text-[30px] leading-[1.05] tracking-[-0.02em] text-ink-700 sm:text-[38px]">
              {firstName ? `Olá, ${firstName}.` : 'Bem-vindo.'}
            </h1>

            <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-[18px] border border-bone-200 bg-bone-100 p-4">
              <div>
                <p className="mono-label">Entrada</p>
                <p className="mt-1 font-display text-[20px] leading-tight text-ink-700 sm:text-[24px]">
                  {checkIn.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}
                </p>
                <p className="text-[11px] capitalize text-ink-400">
                  {checkIn.toLocaleDateString('pt-BR', { weekday: 'long' })}
                </p>
              </div>
              <div className="flex flex-col items-center gap-1 text-ink-300">
                <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-400 whitespace-nowrap">
                  {validation.nights} {validation.nights === 1 ? 'noite' : 'noites'}
                </span>
                <ArrowRight size={16} strokeWidth={1.5} />
              </div>
              <div className="text-right">
                <p className="mono-label">Saída</p>
                <p className="mt-1 font-display text-[20px] leading-tight text-ink-700 sm:text-[24px]">
                  {checkOut.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}
                </p>
                <p className="text-[11px] capitalize text-ink-400">
                  {checkOut.toLocaleDateString('pt-BR', { weekday: 'long' })}
                </p>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="mono-label">reserva · {validation.reservation_code}</span>
              <span className="mono-label">
                {validation.adults} {validation.adults === 1 ? 'adulto' : 'adultos'}
                {validation.children > 0 && ` · ${validation.children} ${validation.children === 1 ? 'criança' : 'crianças'}`}
              </span>
            </div>
            <p className="mt-4 text-sm text-ink-400">
              Preencha antes de chegar e sua entrada fica direta. Leva 2 minutos.
            </p>
          </div>
        </Reveal>

        {/* Progresso */}
        <div className="sticky top-3 z-30">
          <div className="glass-strong flex items-center gap-3 rounded-full px-4 py-2.5">
            <span className="mono-label shrink-0">{doneCount} de {steps.length}</span>
            <div
              className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-ink-700/10 dark:bg-bone-100/10"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-label="Progresso do pré-check-in"
            >
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-sage-500 to-sage-400 transition-[width] duration-mh-slow ease-mh"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="w-9 text-right font-mono text-[11px] tabular-nums text-ink-700">{pct}%</span>
          </div>
        </div>

        {/* 01 · Identificação */}
        <StepCard index={1} total={steps.length} step={steps[0]}>
          <Field label="Nome completo *">
            <input
              value={form.full_name}
              onChange={(e) => setForm(p => ({ ...p, full_name: e.target.value }))}
              className={inputCls}
              autoComplete="name"
              autoFocus
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Tipo de doc">
              <select
                value={form.document_type}
                onChange={(e) => setForm(p => ({ ...p, document_type: e.target.value }))}
                className={inputCls}
              >
                <option value="cpf">CPF</option>
                <option value="rg">RG</option>
                <option value="passport">Passaporte</option>
                <option value="foreign_id">ID estrangeiro</option>
              </select>
            </Field>
            <div className="sm:col-span-2">
              <Field label="Número do documento *">
                <input
                  value={form.document_number}
                  onChange={(e) => setForm(p => ({ ...p, document_number: e.target.value }))}
                  className={inputCls}
                />
              </Field>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Data de nascimento">
              <input
                type="date"
                value={form.date_of_birth}
                onChange={(e) => setForm(p => ({ ...p, date_of_birth: e.target.value }))}
                className={inputCls}
              />
            </Field>
            <Field label="Nacionalidade">
              <input
                value={form.nationality}
                onChange={(e) => setForm(p => ({ ...p, nationality: e.target.value }))}
                placeholder="BR"
                className={inputCls}
              />
            </Field>
          </div>
          <Field label="Profissão">
            <input
              value={form.profession}
              onChange={(e) => setForm(p => ({ ...p, profession: e.target.value }))}
              className={inputCls}
            />
          </Field>
        </StepCard>

        {/* 02 · Contato */}
        <StepCard index={2} total={steps.length} step={steps[1]}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label="E-mail">
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm(p => ({ ...p, email: e.target.value }))}
                className={inputCls}
                autoComplete="email"
              />
            </Field>
            <Field label="Telefone">
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm(p => ({ ...p, phone: e.target.value }))}
                placeholder="+55 11 9..."
                className={inputCls}
                autoComplete="tel"
              />
            </Field>
          </div>
        </StepCard>

        {/* 03 · Endereço */}
        <StepCard index={3} total={steps.length} step={steps[2]}>
          <Field label="Endereço">
            <input
              value={form.address}
              onChange={(e) => setForm(p => ({ ...p, address: e.target.value }))}
              placeholder="Rua, número, complemento"
              className={inputCls}
              autoComplete="street-address"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-1">
              <Field label="Cidade">
                <input
                  value={form.city}
                  onChange={(e) => setForm(p => ({ ...p, city: e.target.value }))}
                  className={inputCls}
                  autoComplete="address-level2"
                />
              </Field>
            </div>
            <Field label="Estado">
              <input
                value={form.state}
                onChange={(e) => setForm(p => ({ ...p, state: e.target.value }))}
                className={inputCls}
                autoComplete="address-level1"
              />
            </Field>
            <Field label="CEP">
              <input
                value={form.zip_code}
                onChange={(e) => setForm(p => ({ ...p, zip_code: e.target.value }))}
                className={inputCls}
                inputMode="numeric"
                autoComplete="postal-code"
              />
            </Field>
          </div>
        </StepCard>

        {/* 04 · Sua viagem */}
        <StepCard index={4} total={steps.length} step={steps[3]}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Motivo">
              <select
                value={form.travel_purpose}
                onChange={(e) => setForm(p => ({ ...p, travel_purpose: e.target.value }))}
                className={inputCls}
              >
                <option value="tourism">Turismo</option>
                <option value="business">Negócios</option>
                <option value="event">Evento</option>
                <option value="health">Saúde</option>
                <option value="other">Outro</option>
              </select>
            </Field>
            <Field label="Cidade de origem">
              <input
                value={form.travel_origin_city}
                onChange={(e) => setForm(p => ({ ...p, travel_origin_city: e.target.value }))}
                className={inputCls}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Como vai chegar">
              <select
                value={form.transport_means}
                onChange={(e) => setForm(p => ({ ...p, transport_means: e.target.value }))}
                className={inputCls}
              >
                <option value="car">Carro</option>
                <option value="plane">Avião</option>
                <option value="bus">Ônibus</option>
                <option value="other">Outro</option>
              </select>
            </Field>
            <Field label="Horário previsto">
              <input
                value={form.arrival_time_estimate}
                onChange={(e) => setForm(p => ({ ...p, arrival_time_estimate: e.target.value }))}
                placeholder="ex: 15h, fim da tarde"
                className={inputCls}
              />
            </Field>
          </div>
        </StepCard>

        {/* 05 · Aceites */}
        <StepCard index={5} total={steps.length} step={steps[4]}>
          <CheckRow
            checked={form.terms_accepted}
            onChange={(v) => setForm(p => ({ ...p, terms_accepted: v }))}
          >
            Li e aceito os <span className="underline decoration-ink-300 underline-offset-2">termos de hospedagem</span> *
          </CheckRow>
          <CheckRow
            checked={form.privacy_accepted}
            onChange={(v) => setForm(p => ({ ...p, privacy_accepted: v }))}
          >
            Concordo com a <span className="underline decoration-ink-300 underline-offset-2">política de privacidade</span> e o tratamento dos meus dados pessoais (LGPD) *
          </CheckRow>
          <CheckRow
            checked={form.marketing_opt_in}
            onChange={(v) => setForm(p => ({ ...p, marketing_opt_in: v }))}
          >
            Quero receber novidades e ofertas <span className="text-ink-400">(opcional)</span>
          </CheckRow>
        </StepCard>

        {error && (
          <div
            role="alert"
            className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text animate-scale-in"
          >
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting || !form.terms_accepted || !form.privacy_accepted}
          className="cc-btn-primary w-full !py-3.5 !text-[15px]"
        >
          {submitting ? (
            <>
              <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
              Enviando…
            </>
          ) : (
            <>
              <Send size={16} strokeWidth={1.5} />
              Concluir pré-check-in
            </>
          )}
        </button>
      </div>
    </PageShell>
  )
}

/** "2026-12-05" → Date local (evita o deslocamento de fuso do parse UTC). */
function parseLocalDate(s: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(s)
}

function PageShell({
  children, propertyName,
}: { children: React.ReactNode; propertyName?: string }) {
  return (
    <div className="relative min-h-screen px-4 pb-12 pt-8 sm:pt-12">
      <header className="mx-auto mb-8 flex max-w-2xl flex-col items-center text-center">
        <Logo size="md" animated />
        {propertyName && <p className="kicker mt-4">{propertyName}</p>}
      </header>
      {children}
      <p className="mono-label mx-auto mt-12 max-w-2xl text-center">
        Mobius Hotel · seus dados são tratados conforme a LGPD
      </p>
    </div>
  )
}

function StepCard({
  index, total, step, children,
}: {
  index: number
  total: number
  step: { title: string; icon: LucideIcon; done: boolean }
  children: React.ReactNode
}) {
  const Icon = step.icon
  return (
    <section className="card-luxury p-5 sm:p-6">
      <header className="mb-4 flex items-center gap-3">
        <span
          className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border font-mono text-[11px] transition-colors duration-mh-base',
            step.done ? 'border-sage-500/30 bg-sage-500/10 text-sage-600' : 'border-bone-300 text-ink-400',
          )}
        >
          {step.done ? <Check size={14} strokeWidth={1.5} /> : String(index).padStart(2, '0')}
        </span>
        <div className="min-w-0 flex-1">
          <p className="mono-label">Etapa {index} de {total}</p>
          <h2 className="font-display text-[20px] leading-tight text-ink-700">{step.title}</h2>
        </div>
        <Icon size={18} strokeWidth={1.5} className="shrink-0 text-ink-300" aria-hidden />
      </header>
      <div className="space-y-3">{children}</div>
    </section>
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
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-clay-500"
      />
      <span className="text-sm leading-snug text-ink-700">{children}</span>
    </label>
  )
}
