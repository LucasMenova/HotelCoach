'use client'

/**
 * Pre-check-in público — hóspede preenche dados antes de chegar.
 *
 * URL: /book/checkin/[token]
 *
 * Sem auth — middleware libera /book/*. Acesso é via token na URL.
 * RPCs validate_pre_checkin_token + submit_pre_checkin aceitam role anon.
 */
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { Logo } from '@/components/brand/Logo'
import { CheckCircle2, AlertCircle, Send } from 'lucide-react'
import { createBrowserClient } from '@supabase/ssr'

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
    if (!form.full_name.trim()) { setError('Informe seu nome completo'); return }
    if (!form.document_number.trim()) { setError('Informe seu documento'); return }
    if (!form.terms_accepted || !form.privacy_accepted) {
      setError('É necessário aceitar termos e privacidade'); return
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
    if (!result.ok) { setError(result.error ?? 'Erro'); return }
    setSubmitted(true)
  }

  if (loading) {
    return <PageShell><div className="text-center text-ink-500">Validando…</div></PageShell>
  }

  if (!validation || validation.ok === false) {
    const errMsg =
      validation?.error === 'invalid_token' ? 'Link inválido ou expirado.'
      : validation?.error === 'expired' ? 'Este link expirou. Peça pra recepção um novo.'
      : 'Não foi possível abrir o check-in.'
    return (
      <PageShell>
        <div className="card-glass p-8 text-center max-w-md mx-auto">
          <div className="mx-auto w-12 h-12 rounded-full bg-status-alert-soft flex items-center justify-center mb-4">
            <AlertCircle size={22} strokeWidth={1.5} className="text-status-alert-text" />
          </div>
          <h1 className="font-display text-xl text-ink-700 mb-2">Não foi possível abrir</h1>
          <p className="text-sm text-ink-500">{errMsg}</p>
        </div>
      </PageShell>
    )
  }

  if (submitted) {
    return (
      <PageShell propertyName={validation.property_name}>
        <div className="card-glass p-10 text-center max-w-md mx-auto">
          <div className="mx-auto w-14 h-14 rounded-full bg-sage-100 flex items-center justify-center mb-5">
            <CheckCircle2 size={28} strokeWidth={1.5} className="text-sage-700" />
          </div>
          <h1 className="font-display text-2xl text-ink-700 mb-2">Check-in adiantado.</h1>
          <p className="text-sm text-ink-500 mb-1">
            Recebemos seus dados, {form.full_name.split(' ')[0]}.
          </p>
          <p className="text-sm text-ink-500">
            Nos vemos no dia {new Date(validation.check_in_date).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' })}.
          </p>
        </div>
      </PageShell>
    )
  }

  return (
    <PageShell propertyName={validation.property_name}>
      <div className="max-w-2xl mx-auto space-y-5">
        {/* Hero da reserva */}
        <div className="card-glass p-5">
          <p className="text-[11px] uppercase tracking-wider text-cc-text-muted mb-1">Sua reserva</p>
          <h1 className="font-display text-2xl text-ink-700 mb-1">
            {validation.guest_name_hint ?? 'Bem-vindo'}
          </h1>
          <p className="text-sm text-ink-600">
            <span className="font-mono text-xs text-ink-400">{validation.reservation_code}</span>
            {' · '}
            {new Date(validation.check_in_date).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })}
            {' → '}
            {new Date(validation.check_out_date).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })}
            {' · '}{validation.nights} {validation.nights === 1 ? 'noite' : 'noites'}
          </p>
          <p className="text-xs text-ink-500 mt-2">
            Preencha seus dados antes de chegar pra sua entrada ser direta.
            Leva 2 minutos.
          </p>
        </div>

        {/* Form */}
        <div className="card-glass p-6 space-y-5">
          <Section title="Identificação">
            <Field label="Nome completo *">
              <input
                value={form.full_name}
                onChange={(e) => setForm(p => ({ ...p, full_name: e.target.value }))}
                className="input"
                autoFocus
              />
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Tipo de doc">
                <select
                  value={form.document_type}
                  onChange={(e) => setForm(p => ({ ...p, document_type: e.target.value }))}
                  className="input"
                >
                  <option value="cpf">CPF</option>
                  <option value="rg">RG</option>
                  <option value="passport">Passaporte</option>
                  <option value="foreign_id">ID estrangeiro</option>
                </select>
              </Field>
              <div className="col-span-2">
                <Field label="Número do documento *">
                  <input
                    value={form.document_number}
                    onChange={(e) => setForm(p => ({ ...p, document_number: e.target.value }))}
                    className="input"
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
                  className="input"
                />
              </Field>
              <Field label="Nacionalidade">
                <input
                  value={form.nationality}
                  onChange={(e) => setForm(p => ({ ...p, nationality: e.target.value }))}
                  placeholder="BR"
                  className="input"
                />
              </Field>
            </div>
            <Field label="Profissão">
              <input
                value={form.profession}
                onChange={(e) => setForm(p => ({ ...p, profession: e.target.value }))}
                className="input"
              />
            </Field>
          </Section>

          <Section title="Contato">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="E-mail">
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm(p => ({ ...p, email: e.target.value }))}
                  className="input"
                />
              </Field>
              <Field label="Telefone">
                <input
                  value={form.phone}
                  onChange={(e) => setForm(p => ({ ...p, phone: e.target.value }))}
                  placeholder="+55 11 9..."
                  className="input"
                />
              </Field>
            </div>
          </Section>

          <Section title="Endereço">
            <Field label="Endereço">
              <input
                value={form.address}
                onChange={(e) => setForm(p => ({ ...p, address: e.target.value }))}
                placeholder="Rua, número, complemento"
                className="input"
              />
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Cidade">
                <input
                  value={form.city}
                  onChange={(e) => setForm(p => ({ ...p, city: e.target.value }))}
                  className="input"
                />
              </Field>
              <Field label="Estado">
                <input
                  value={form.state}
                  onChange={(e) => setForm(p => ({ ...p, state: e.target.value }))}
                  className="input"
                />
              </Field>
              <Field label="CEP">
                <input
                  value={form.zip_code}
                  onChange={(e) => setForm(p => ({ ...p, zip_code: e.target.value }))}
                  className="input"
                />
              </Field>
            </div>
          </Section>

          <Section title="Sua viagem">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Motivo">
                <select
                  value={form.travel_purpose}
                  onChange={(e) => setForm(p => ({ ...p, travel_purpose: e.target.value }))}
                  className="input"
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
                  className="input"
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Como vai chegar">
                <select
                  value={form.transport_means}
                  onChange={(e) => setForm(p => ({ ...p, transport_means: e.target.value }))}
                  className="input"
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
                  className="input"
                />
              </Field>
            </div>
          </Section>

          <Section title="Aceites">
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.terms_accepted}
                onChange={(e) => setForm(p => ({ ...p, terms_accepted: e.target.checked }))}
                className="mt-1"
              />
              <span className="text-sm text-ink-700">
                Li e aceito os <span className="underline">termos de hospedagem</span> *
              </span>
            </label>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.privacy_accepted}
                onChange={(e) => setForm(p => ({ ...p, privacy_accepted: e.target.checked }))}
                className="mt-1"
              />
              <span className="text-sm text-ink-700">
                Concordo com a <span className="underline">política de privacidade</span> e tratamento dos meus dados pessoais (LGPD) *
              </span>
            </label>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.marketing_opt_in}
                onChange={(e) => setForm(p => ({ ...p, marketing_opt_in: e.target.checked }))}
                className="mt-1"
              />
              <span className="text-sm text-ink-700">
                Quero receber novidades e ofertas (opcional)
              </span>
            </label>
          </Section>

          {error && (
            <div className="text-sm text-status-alert-text bg-status-alert-soft border border-status-alert-border px-3 py-2 rounded-[10px]">
              {error}
            </div>
          )}

          <button
            onClick={handleSubmit}
            disabled={submitting || !form.terms_accepted || !form.privacy_accepted}
            className="w-full px-5 py-3 rounded-full text-sm font-medium text-bone-50
                       bg-sage-700 hover:bg-sage-800 disabled:opacity-50
                       inline-flex items-center justify-center gap-2 shadow-sm"
          >
            <Send size={14} strokeWidth={1.5} />
            {submitting ? 'Enviando…' : 'Concluir pré-check-in'}
          </button>
        </div>
      </div>
    </PageShell>
  )
}

function PageShell({
  children, propertyName,
}: { children: React.ReactNode; propertyName?: string }) {
  return (
    <div className="min-h-screen bg-cc-surface glass-canvas py-10 px-4">
      <div className="max-w-2xl mx-auto mb-8 text-center">
        <Logo variant="primary" theme="bone" size={40} />
        {propertyName && (
          <p className="mt-3 text-xs uppercase tracking-wider text-cc-text-muted">{propertyName}</p>
        )}
      </div>
      {children}
      <p className="text-[10px] text-ink-400 text-center mt-10">
        Mobius Hotel · seus dados são tratados conforme LGPD
      </p>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider text-cc-text-muted mb-2">{title}</p>
      <div className="space-y-3">{children}</div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-[11px] text-ink-600 mb-1 block">{label}</label>
      {children}
    </div>
  )
}
