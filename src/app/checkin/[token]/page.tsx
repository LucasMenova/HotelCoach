'use client'

/**
 * Check-in online — fluxo único do hóspede.
 *
 * URL: /checkin/[token] · sem login (o token do link é a credencial).
 * /book/checkin/[token] (rota antiga) redireciona para cá com o mesmo token.
 *
 * Etapas (as opcionais somem conforme a configuração do hotel —
 * checkin_online_settings):
 *   1. Dados      — FNRH v2 (domínios oficiais), CPF validado
 *   2. Viagem     — endereço com CEP automático, motivo, transporte, ETA
 *   3. Acompanhantes — menores com data de nascimento e responsável
 *   4. Documento  — foto (bucket privado, retenção curta)
 *   5. Termos     — texto canônico do hotel + assinatura em canvas
 *                   (hash, IP e horário registrados no banco)
 *   6. Pagamento  — saldo (Pix/cartão) e caução via createCharge
 *   7. Revisão    — conclusão confere as etapas exigidas no servidor e
 *                   envia a confirmação ao hóspede
 * Cada "Continuar" grava no banco: dá para fechar e voltar pelo mesmo link.
 * Pré-check-in aprovado ou reserva encerrada não aceita novo envio.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import {
  AlertCircle, ArrowRight, BedDouble, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, CreditCard, FileSignature,
  IdCard, Loader2, MapPin, Pencil, Plane, Plus, ShieldCheck, Trash2, User, Users,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Logo } from '@/components/layout/Logo'
import { Reveal } from '@/components/fx/Motion'
import { cn } from '@/lib/utils'
import {
  BR_STATES, COMMON_COUNTRIES, FNRH_DISABILITY, FNRH_DISABILITY_TYPES, FNRH_GENDERS, FNRH_PURPOSES, FNRH_RACES,
  FNRH_TRANSPORTS, isMinor, isValidCpf, onlyDigits,
} from '@/lib/integrations/fiscal/fnrh-domains'
import { lookupCep } from '@/components/fiscal/cep'
import { formatBRL } from '@/lib/integrations/payments/types'
import { SignaturePad } from '@/components/checkin/SignaturePad'
import { DocumentCapture } from '@/components/checkin/DocumentCapture'
import { CheckinPayment } from '@/components/checkin/CheckinPayment'
import {
  checkinError, type CheckinContext, type CheckinContextResult, type CheckinSteps, type Companion, type FnrhExtra,
} from '@/components/checkin/types'

// ─── Mapeamentos FNRH (oficial) ↔ colunas legadas do pré-check-in ───────
const GENDER_LEGACY: Record<string, string> = { MULHER: 'female', HOMEM: 'male', OUTRO: 'other', NAOINFORMADO: 'prefer_not_say' }
const GENDER_FROM_LEGACY: Record<string, string> = { female: 'MULHER', male: 'HOMEM', other: 'OUTRO', prefer_not_say: 'NAOINFORMADO' }
const PURPOSE_LEGACY: Record<string, string> = { LAZER_FERIAS: 'tourism', NEGOCIOS: 'business', CONGRESSO_FEIRA: 'event', SAUDE: 'health' }
const PURPOSE_FROM_LEGACY: Record<string, string> = { tourism: 'LAZER_FERIAS', leisure: 'LAZER_FERIAS', business: 'NEGOCIOS', event: 'CONGRESSO_FEIRA', health: 'SAUDE' }
const TRANSPORT_LEGACY: Record<string, string> = { AUTOMOVEL: 'car', AVIAO: 'plane', ONIBUS: 'bus' }
const TRANSPORT_FROM_LEGACY: Record<string, string> = { car: 'AUTOMOVEL', rental: 'AUTOMOVEL', plane: 'AVIAO', bus: 'ONIBUS' }

const RELATIONSHIPS = [
  { id: 'spouse', label: 'Cônjuge' },
  { id: 'child', label: 'Filho(a)' },
  { id: 'parent', label: 'Pai/Mãe' },
  { id: 'friend', label: 'Amigo(a)' },
  { id: 'colleague', label: 'Colega' },
  { id: 'other', label: 'Outro' },
]

type StepId = 'dados' | 'viagem' | 'acompanhantes' | 'documento' | 'termos' | 'pagamento' | 'revisao'

const STEP_META: Record<StepId, { short: string; label: string; icon: typeof User }> = {
  dados: { short: 'Dados', label: 'Dados pessoais', icon: User },
  viagem: { short: 'Viagem', label: 'Endereço e chegada', icon: MapPin },
  acompanhantes: { short: 'Grupo', label: 'Acompanhantes', icon: Users },
  documento: { short: 'Doc.', label: 'Documento', icon: IdCard },
  termos: { short: 'Termos', label: 'Termos e assinatura', icon: FileSignature },
  pagamento: { short: 'Pagto.', label: 'Pagamento', icon: CreditCard },
  revisao: { short: 'Revisão', label: 'Revisão', icon: CheckCircle2 },
}

type Form = {
  full_name: string
  social_name: string
  document_type: 'cpf' | 'passport' | 'rg' | 'foreign_id'
  document_number: string
  document_country: string
  date_of_birth: string
  nationality: string
  gender: string // FNRH
  race: string // FNRH
  disability: string
  disability_type: string
  profession: string
  email: string
  phone: string
  zip_code: string
  street: string
  street_number: string
  complement: string
  neighborhood: string
  city: string
  state: string
  country: string
  city_ibge: string
  travel_origin_city: string
  travel_purpose: string // FNRH
  transport: string // FNRH
  eta: string
  guardian_name: string
  guardian_document_type: 'CPF' | 'PASSAPORTE'
  guardian_document_number: string
  marketing_opt_in: boolean
}

const EMPTY: Form = {
  full_name: '', social_name: '', document_type: 'cpf', document_number: '', document_country: 'BR', date_of_birth: '',
  nationality: 'BR', gender: '', race: '', disability: 'NAO', disability_type: '', profession: '', email: '', phone: '',
  zip_code: '', street: '', street_number: '', complement: '', neighborhood: '', city: '', state: '', country: 'BR', city_ibge: '',
  travel_origin_city: '', travel_purpose: 'LAZER_FERIAS', transport: 'AUTOMOVEL', eta: '15:00',
  guardian_name: '', guardian_document_type: 'CPF', guardian_document_number: '', marketing_opt_in: false,
}

const ETA_CHIPS = ['12:00', '15:00', '18:00', '21:00']

function formatDateBR(d: string | null | undefined): string {
  if (!d) return '—'
  const [y, m, day] = d.split('-').map(Number)
  if (!y || !m || !day) return d
  return `${String(day).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
}

function longDateBR(d: string | null | undefined): string {
  if (!d) return ''
  const [y, m, day] = d.split('-').map(Number)
  const dt = new Date(y, (m || 1) - 1, day || 1, 12)
  return dt.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })
}

function stripEmpty<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined)) as Partial<T>
}

export default function PublicCheckinPage() {
  const params = useParams()
  const token = String(params?.token ?? '')

  const [loading, setLoading] = useState(true)
  const [ctx, setCtx] = useState<CheckinContext | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [form, setForm] = useState<Form>(EMPTY)
  const [companions, setCompanions] = useState<Companion[]>([])
  const [companionsTouched, setCompanionsTouched] = useState(false)
  const [steps, setSteps] = useState<CheckinSteps>({ data: false, document: false, signature: false, payment: false, completed: false })
  const [step, setStep] = useState<StepId>('dados')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState(false)
  const [done, setDone] = useState<{ eta: string | null; channel?: string } | null>(null)
  const stepperRef = useRef<HTMLDivElement>(null)

  // Termos
  const [acceptTerms, setAcceptTerms] = useState(false)
  const [acceptPrivacy, setAcceptPrivacy] = useState(false)
  const [signerName, setSignerName] = useState('')
  const [signature, setSignature] = useState('')
  const [cepBusy, setCepBusy] = useState(false)

  const load = useCallback(async () => {
    if (!token) return
    setLoading(true)
    try {
      const { data, error: rpcErr } = await supabase.rpc('checkin_online_context', { p_token: token })
      const r = data as CheckinContextResult | null
      if (rpcErr || !r) {
        setLoadError('indisponivel')
        return
      }
      if (!r.ok) {
        setLoadError(r.error)
        return
      }
      setCtx(r)
      const pre = r.pre_checkin
      if (pre) setSteps(pre.steps)
      const pf = pre?.prefill
      setForm((f) => ({
        ...f,
        full_name: pf?.full_name || r.guest.name_hint || f.full_name,
        document_type: (pf?.document_type as Form['document_type']) || f.document_type,
        document_country: pf?.document_country || f.document_country,
        nationality: pf?.nationality || f.nationality,
        gender: (pf?.gender && GENDER_FROM_LEGACY[pf.gender]) || f.gender,
        profession: pf?.profession || f.profession,
        city: pf?.city || f.city,
        state: pf?.state || f.state,
        country: pf?.country || f.country,
        travel_origin_city: pf?.travel_origin_city || f.travel_origin_city,
        travel_purpose: (pf?.travel_purpose && PURPOSE_FROM_LEGACY[pf.travel_purpose]) || f.travel_purpose,
        transport: (pf?.transport_means && TRANSPORT_FROM_LEGACY[pf.transport_means]) || f.transport,
        eta: pf?.arrival_time_estimate || r.reservation.arrival_time_estimate || f.eta,
        marketing_opt_in: pf?.marketing_opt_in ?? f.marketing_opt_in,
      }))
      setSignerName(pf?.full_name || r.guest.name_hint || '')
    } finally {
      setLoading(false)
    }
  }, [token])

  // Página pública (fora do (app)): sem PropertyContext, carrega direto pelo token.
  useEffect(() => {
    void load()
  }, [load])

  const flow = useMemo<StepId[]>(() => {
    if (!ctx) return ['dados']
    const s: StepId[] = ['dados', 'viagem', 'acompanhantes', 'documento', 'termos']
    const p = ctx.payment
    if (p.enabled && ((p.balance_enabled && p.has_due) || p.deposit_amount > 0)) s.push('pagamento')
    s.push('revisao')
    return s
  }, [ctx])

  // Retoma na primeira etapa pendente.
  const resumed = useRef(false)
  useEffect(() => {
    if (!ctx || resumed.current) return
    resumed.current = true
    const pre = ctx.pre_checkin
    if (!pre || pre.status === 'rejected') return
    const st = pre.steps
    if (!st.data) return
    if (ctx.settings.require_document && !st.document) setStep('documento')
    else if (!st.signature && ctx.settings.require_signature) setStep('termos')
    else if (flow.includes('pagamento') && !st.payment) setStep('pagamento')
    else setStep('revisao')
  }, [ctx, flow])

  const idx = flow.indexOf(step)
  const goStep = (s: StepId) => {
    setError(null)
    setFieldErrors({})
    setStep(s)
    requestAnimationFrame(() => {
      const el = stepperRef.current
      if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }
  const next = () => goStep(flow[Math.min(idx + 1, flow.length - 1)])
  const back = () => goStep(flow[Math.max(idx - 1, 0)])

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    if (fieldErrors[k as string]) setFieldErrors((e) => ({ ...e, [k as string]: '' }))
  }

  const pre = ctx?.pre_checkin ?? null
  const pf = pre?.prefill
  const hasSavedDoc = !!pf?.document_masked
  const checkInDate = ctx?.reservation.check_in_date ?? null

  // ─── Persistência ───────────────────────────────────────────────────
  const buildFnrh = (): FnrhExtra =>
    stripEmpty({
      social_name: form.social_name.trim(),
      race: form.race,
      disability: form.disability,
      disability_type: form.disability === 'SIM' ? form.disability_type : '',
      street_number: form.street_number.trim(),
      complement: form.complement.trim(),
      neighborhood: form.neighborhood.trim(),
      city_ibge: form.city_ibge,
      travel_purpose: form.travel_purpose,
      transport: form.transport,
      gender: form.gender,
      guardian_name: form.guardian_name.trim(),
      guardian_document_type: form.guardian_name.trim() ? form.guardian_document_type : '',
      guardian_document_number: onlyDigits(form.guardian_document_number) || form.guardian_document_number.trim(),
    }) as FnrhExtra

  const save = async (payload: Record<string, unknown>): Promise<boolean> => {
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('checkin_online_save', { p_token: token, p_payload: payload })
      const r = data as { ok: boolean; error?: string; steps?: CheckinSteps } | null
      if (rpcErr || !r?.ok) {
        setError(checkinError(r?.error))
        return false
      }
      if (r.steps) setSteps(r.steps)
      return true
    } catch {
      setError('Sem conexão. Tente de novo em um momento.')
      return false
    } finally {
      setSaving(false)
    }
  }

  const submitDados = async () => {
    const errs: Record<string, string> = {}
    if (form.full_name.trim().split(/\s+/).length < 2) errs.full_name = 'Nome e sobrenome, como no documento.'
    const docRequired = !hasSavedDoc
    if (docRequired && !form.document_number.trim()) errs.document_number = 'Informe o número do documento.'
    if (form.document_type === 'cpf' && form.document_number.trim() && !isValidCpf(form.document_number)) errs.document_number = 'CPF inválido. Confira os números.'
    if (!form.date_of_birth && !pf?.has_birth_date) errs.date_of_birth = 'Informe a data de nascimento.'
    if (form.date_of_birth && form.date_of_birth > new Date().toISOString().slice(0, 10)) errs.date_of_birth = 'Data no futuro.'
    if (!form.email.trim() && !form.phone.trim() && !pf?.email_masked && !pf?.phone_masked) errs.email = 'Informe e-mail ou telefone.'
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errs.email = 'E-mail inválido.'
    if (form.date_of_birth && isMinor(form.date_of_birth, checkInDate) && !form.guardian_name.trim()) errs.guardian_name = 'Menor de 18 anos: informe o responsável.'
    setFieldErrors(errs)
    if (Object.values(errs).some(Boolean)) return
    const ok = await save({
      full_name: form.full_name.trim(),
      document_type: form.document_type,
      document_number: form.document_type === 'cpf' ? onlyDigits(form.document_number) : form.document_number.trim(),
      document_country: form.document_country,
      date_of_birth: form.date_of_birth || null,
      nationality: form.nationality,
      gender: GENDER_LEGACY[form.gender] ?? '',
      profession: form.profession.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      fnrh: buildFnrh(),
    })
    if (ok) {
      if (!signerName.trim()) setSignerName(form.full_name.trim())
      next()
    }
  }

  const submitViagem = async () => {
    const errs: Record<string, string> = {}
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.eta)) errs.eta = 'Escolha um horário.'
    setFieldErrors(errs)
    if (Object.values(errs).some(Boolean)) return
    const address = [form.street.trim(), form.street_number.trim()].filter(Boolean).join(', ') + (form.complement.trim() ? ` · ${form.complement.trim()}` : '')
    const ok = await save({
      zip_code: onlyDigits(form.zip_code),
      address,
      city: form.city.trim(),
      state: form.state,
      country: form.country,
      travel_origin_city: form.travel_origin_city.trim() || form.city.trim(),
      travel_purpose: PURPOSE_LEGACY[form.travel_purpose] ?? 'other',
      transport_means: TRANSPORT_LEGACY[form.transport] ?? 'other',
      arrival_time_estimate: form.eta,
      fnrh: buildFnrh(),
    })
    if (ok) next()
  }

  const submitAcompanhantes = async () => {
    const errs: Record<string, string> = {}
    companions.forEach((c, i) => {
      if (c.full_name.trim().split(/\s+/).length < 2) errs[`c${i}`] = 'Nome e sobrenome.'
      if (c.birth_date && isMinor(c.birth_date, checkInDate) && !c.relationship) errs[`c${i}`] = 'Informe o parentesco do menor.'
    })
    const anyMinor = companions.some((c) => c.birth_date && isMinor(c.birth_date, checkInDate))
    if (anyMinor && form.date_of_birth && isMinor(form.date_of_birth, checkInDate)) errs.guardian = 'Menores precisam viajar com um adulto responsável.'
    setFieldErrors(errs)
    if (Object.values(errs).some(Boolean)) return
    const payload: Record<string, unknown> = {}
    if (companionsTouched || companions.length > 0) {
      payload.companions = companions.map((c) => ({
        full_name: c.full_name.trim(),
        document_number: c.document_number.trim(),
        birth_date: c.birth_date || null,
        relationship: c.relationship || null,
        is_minor: !!(c.birth_date && isMinor(c.birth_date, checkInDate)),
      }))
    }
    const ok = Object.keys(payload).length ? await save(payload) : true
    if (ok) next()
  }

  const submitTermos = async () => {
    if (!ctx) return
    const errs: Record<string, string> = {}
    if (!acceptTerms) errs.terms = 'Aceite os termos de hospedagem.'
    if (!acceptPrivacy) errs.privacy = 'Aceite o tratamento dos dados (LGPD).'
    if (!signerName.trim()) errs.signer = 'Digite seu nome.'
    if (ctx.settings.require_signature && signature.length < 40) errs.signature = 'Assine no quadro.'
    setFieldErrors(errs)
    if (Object.values(errs).some(Boolean)) return
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('checkin_online_sign', {
        p_token: token,
        p_signature_path: signature,
        p_signer_name: signerName.trim(),
        p_accept_terms: acceptTerms,
        p_accept_privacy: acceptPrivacy,
        p_marketing: form.marketing_opt_in,
        p_terms_sha256: ctx.settings.terms_sha256,
      })
      const r = data as { ok: boolean; error?: string; steps?: CheckinSteps } | null
      if (rpcErr || !r?.ok) {
        setError(checkinError(r?.error))
        if (r?.error === 'terms_changed') void load()
        return
      }
      if (r.steps) setSteps(r.steps)
      next()
    } catch {
      setError('Sem conexão. Tente de novo em um momento.')
    } finally {
      setSaving(false)
    }
  }

  const complete = async () => {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/checkin/${encodeURIComponent(token)}/complete`, { method: 'POST' })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; missing?: string[]; eta?: string | null; confirmation?: { sent: boolean; channel?: string } }
      if (!res.ok || !json.ok) {
        if (json.error === 'incomplete' && json.missing?.length) {
          const map: Record<string, StepId> = { data: 'dados', document: 'documento', signature: 'termos', terms: 'termos', payment: 'pagamento', deposit: 'pagamento' }
          const target = map[json.missing[0]]
          const names: Record<string, string> = { data: 'dados', document: 'documento', signature: 'assinatura', terms: 'termos', payment: 'pagamento', deposit: 'caução' }
          setError(`Falta concluir: ${json.missing.map((m) => names[m] ?? m).join(', ')}.`)
          if (target && flow.includes(target)) setTimeout(() => goStep(target), 900)
          return
        }
        setError(checkinError(json.error))
        return
      }
      setDone({ eta: json.eta ?? form.eta, channel: json.confirmation?.sent ? json.confirmation.channel : undefined })
      setEditing(false)
    } catch {
      setError('Sem conexão. Tente de novo em um momento.')
    } finally {
      setSaving(false)
    }
  }

  const lookup = async () => {
    const d = onlyDigits(form.zip_code)
    if (d.length !== 8) return
    setCepBusy(true)
    const r = await lookupCep(d)
    setCepBusy(false)
    if (!r) {
      setFieldErrors((e) => ({ ...e, zip_code: 'CEP não encontrado. Preencha o endereço.' }))
      return
    }
    setForm((f) => ({
      ...f,
      street: r.logradouro || f.street,
      neighborhood: r.bairro || f.neighborhood,
      city: r.cidade || f.city,
      state: r.uf || f.state,
      city_ibge: r.ibge || f.city_ibge,
      country: 'BR',
    }))
  }

  const onPaymentStatus = useCallback((kind: 'balance' | 'deposit', status: string) => {
    if ((kind === 'balance' && status === 'paid') || (kind === 'deposit' && (status === 'authorized' || status === 'paid'))) {
      setSteps((s) => ({ ...s, payment: true }))
    }
  }, [])

  // ─── Estados de página ──────────────────────────────────────────────
  if (loading) {
    return (
      <Shell>
        <div role="status" className="mx-auto max-w-2xl space-y-4">
          <div className="card-luxury space-y-3 p-6">
            <div className="h-3 w-24 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="h-8 w-2/3 rounded-full bg-ink-700/5 skeleton-shimmer" />
            <div className="h-16 w-full rounded-[18px] bg-ink-700/5 skeleton-shimmer" />
          </div>
          <p className="mono-label inline-flex w-full items-center justify-center gap-2">
            <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
            Verificando link…
          </p>
        </div>
      </Shell>
    )
  }

  if (loadError || !ctx) {
    const code = loadError === 'expired' || loadError === 'invalid_token' ? loadError : 'indisponivel'
    return (
      <Shell>
        <Notice
          tone="alert"
          kicker="Check-in online"
          title={code === 'expired' ? 'Este link expirou.' : 'Link inválido.'}
          body={code === 'indisponivel' ? 'Não foi possível abrir o link. Tente de novo em um momento ou fale com a recepção.' : checkinError(code)}
          code={code}
        />
      </Shell>
    )
  }

  const firstName = (pf?.full_name || ctx.guest.name_hint || '').trim().split(/\s+/)[0]

  if (ctx.state === 'closed') {
    return (
      <Shell propertyName={ctx.property.name}>
        <Notice
          tone="info"
          kicker="Check-in online"
          title={ctx.reservation.status === 'checked_in' ? 'Check-in já feito no hotel.' : 'Reserva encerrada.'}
          body={ctx.reservation.status === 'checked_in' ? `Boa estadia${firstName ? `, ${firstName}` : ''}. Para qualquer pedido, fale com a recepção.` : 'Este link não aceita mais alterações. Fale com o hotel se precisar.'}
          code={`reserva · ${ctx.reservation.code}`}
        />
      </Shell>
    )
  }

  if (ctx.state === 'approved') {
    return (
      <Shell propertyName={ctx.property.name}>
        <Notice
          tone="ok"
          kicker="Check-in online"
          title="Recepção confirmou seu check-in."
          body={`Tudo certo${firstName ? `, ${firstName}` : ''}. Esperamos você em ${longDateBR(ctx.reservation.check_in_date)}, a partir das ${ctx.settings.checkin_time}. Para mudar algum dado, fale com o hotel.`}
          code={`reserva · ${ctx.reservation.code}`}
        />
      </Shell>
    )
  }

  if (done || (ctx.state === 'completed' && !editing)) {
    const eta = done?.eta ?? pf?.arrival_time_estimate ?? ctx.reservation.arrival_time_estimate
    return (
      <Shell propertyName={ctx.property.name}>
        <Reveal className="mx-auto max-w-md space-y-4">
          <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center sm:p-10">
            <span className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-full bg-sage-500/10 ring-1 ring-inset ring-sage-500/20 animate-scale-in">
              <CheckCircle2 size={28} strokeWidth={1.5} className="text-sage-600" />
            </span>
            <p className="kicker mb-2">Check-in online</p>
            <h1 className="font-display text-[32px] leading-tight text-ink-700">Tudo pronto{firstName ? `, ${firstName}` : ''}.</h1>
            <p className="mt-3 text-sm leading-relaxed text-ink-400">
              Esperamos você em <strong className="font-medium text-ink-700">{longDateBR(ctx.reservation.check_in_date)}</strong>, a partir das{' '}
              {ctx.settings.checkin_time}
              {eta ? (
                <>
                  {' '}· previsão <strong className="font-medium text-ink-700">{eta}</strong>
                </>
              ) : null}
              .
            </p>
            <p className="mt-2 text-sm text-ink-400">Na chegada, apresente o documento original.</p>
            {done?.channel && <p className="mono-label mt-5">confirmação enviada · {done.channel === 'whatsapp' ? 'WhatsApp' : done.channel === 'email' ? 'e-mail' : 'SMS'}</p>}
            <p className="mono-label mt-2">reserva · {ctx.reservation.code}</p>
          </div>
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                setDone(null)
                setEditing(true)
                setStep('dados')
                void load()
              }}
              className="cc-btn-ghost !text-xs"
            >
              <Pencil size={13} strokeWidth={1.5} />
              Corrigir meus dados
            </button>
          </div>
        </Reveal>
      </Shell>
    )
  }

  const inputCls = 'input text-base sm:text-sm'
  const meta = STEP_META[step]
  const guestMinor = !!form.date_of_birth && isMinor(form.date_of_birth, checkInDate)

  return (
    <Shell propertyName={ctx.property.name}>
      <div className="mx-auto max-w-2xl space-y-5">
        {/* Reserva */}
        <Reveal>
          <div className="glass-strong liquid-edge rounded-[28px] p-6 sm:p-7">
            <p className="kicker mb-2">Check-in online · {ctx.property.name}</p>
            <h1 className="font-display text-[30px] leading-[1.05] tracking-[-0.02em] text-ink-700 sm:text-[38px]">
              {firstName ? `Olá, ${firstName}.` : 'Bem-vindo.'}
            </h1>
            <p className="mt-2 text-sm text-ink-400">Adiante o check-in em poucos minutos e chegue direto ao quarto.</p>
            <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-[18px] border border-bone-200 bg-bone-100 p-4">
              <div>
                <p className="mono-label">Entrada</p>
                <p className="mt-1 font-display text-[20px] leading-tight text-ink-700 sm:text-[24px]">{formatDateBR(ctx.reservation.check_in_date)}</p>
                <p className="mono-label mt-0.5">a partir das {ctx.settings.checkin_time}</p>
              </div>
              <div className="flex flex-col items-center gap-1 text-ink-300">
                <span className="whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.08em] text-ink-400">
                  {ctx.reservation.nights} {ctx.reservation.nights === 1 ? 'noite' : 'noites'}
                </span>
                <ArrowRight size={16} strokeWidth={1.5} />
              </div>
              <div className="text-right">
                <p className="mono-label">Saída</p>
                <p className="mt-1 font-display text-[20px] leading-tight text-ink-700 sm:text-[24px]">{formatDateBR(ctx.reservation.check_out_date)}</p>
                <p className="mono-label mt-0.5">até as {ctx.settings.checkout_time}</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="mono-label">reserva · {ctx.reservation.code}</span>
              {ctx.reservation.room_type && (
                <span className="mono-label inline-flex items-center gap-1">
                  <BedDouble size={11} strokeWidth={1.5} />
                  {ctx.reservation.room_type}
                </span>
              )}
              <span className="mono-label">
                {ctx.reservation.adults} {ctx.reservation.adults === 1 ? 'adulto' : 'adultos'}
                {ctx.reservation.children ? ` · ${ctx.reservation.children} ${ctx.reservation.children === 1 ? 'criança' : 'crianças'}` : ''}
              </span>
            </div>
          </div>
        </Reveal>

        {pre?.status === 'rejected' && pre.rejection_reason && (
          <div role="status" className="flex items-start gap-3 rounded-[18px] border border-status-attention-border bg-status-attention-soft px-4 py-3.5 text-sm text-status-attention-text">
            <AlertCircle size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">A recepção pediu uma correção.</p>
              <p className="mt-0.5 opacity-90">{pre.rejection_reason}</p>
            </div>
          </div>
        )}

        {/* Progresso */}
        <div ref={stepperRef} className="scroll-mt-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="mono-label">
              Etapa {idx + 1} de {flow.length}
            </span>
            <span className="mono-label">{meta.label}</span>
          </div>
          <ol className="flex gap-1.5" aria-label="Etapas">
            {flow.map((s, i) => (
              <li key={s} className="flex-1" aria-current={s === step ? 'step' : undefined}>
                <span className="sr-only">{STEP_META[s].label}</span>
                <div className="relative h-1 overflow-hidden rounded-full bg-ink-700/10 dark:bg-bone-100/10">
                  <div
                    className={cn(
                      'absolute inset-y-0 left-0 rounded-full transition-[width,background-color] duration-mh-slow ease-mh',
                      i === idx ? 'bg-clay-400' : 'bg-sage-500',
                    )}
                    style={{ width: i <= idx ? '100%' : '0%' }}
                  />
                </div>
              </li>
            ))}
          </ol>
        </div>

        {/* 1 · Dados */}
        {step === 'dados' && (
          <StepCard icon={User} title="Dados pessoais" hint="Como no documento. Os dados vão para a Ficha Nacional de Registro de Hóspedes (FNRH).">
            <Field label="Nome completo *" error={fieldErrors.full_name}>
              <input className={inputCls} value={form.full_name} autoComplete="name" onChange={(e) => set('full_name', e.target.value)} />
            </Field>
            <Field label="Nome social" hint="opcional">
              <input className={inputCls} value={form.social_name} onChange={(e) => set('social_name', e.target.value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Documento">
                <select className={inputCls} value={form.document_type} onChange={(e) => set('document_type', e.target.value as Form['document_type'])}>
                  <option value="cpf">CPF</option>
                  <option value="passport">Passaporte</option>
                  <option value="rg">RG</option>
                  <option value="foreign_id">Doc. estrangeiro</option>
                </select>
              </Field>
              <div className="col-span-2 sm:col-span-1">
                <Field label={hasSavedDoc ? 'Número' : 'Número *'} error={fieldErrors.document_number}>
                  <input
                    className={inputCls}
                    value={form.document_number}
                    inputMode={form.document_type === 'cpf' ? 'numeric' : 'text'}
                    placeholder={hasSavedDoc ? `${pf?.document_masked} · manter` : form.document_type === 'cpf' ? '000.000.000-00' : ''}
                    onChange={(e) => set('document_number', e.target.value)}
                  />
                </Field>
              </div>
              <Field label="País do doc.">
                <CountrySelect className={inputCls} value={form.document_country} onChange={(v) => set('document_country', v)} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={pf?.has_birth_date ? 'Nascimento' : 'Nascimento *'} error={fieldErrors.date_of_birth}>
                <input type="date" className={inputCls} value={form.date_of_birth} max={new Date().toISOString().slice(0, 10)} onChange={(e) => set('date_of_birth', e.target.value)} />
              </Field>
              <Field label="Nacionalidade">
                <CountrySelect className={inputCls} value={form.nationality} onChange={(v) => set('nationality', v)} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Gênero">
                <select className={inputCls} value={form.gender} onChange={(e) => set('gender', e.target.value)}>
                  <option value="">—</option>
                  {FNRH_GENDERS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Raça/cor">
                <select className={inputCls} value={form.race} onChange={(e) => set('race', e.target.value)}>
                  <option value="">—</option>
                  {FNRH_RACES.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Pessoa com deficiência">
                <select className={inputCls} value={form.disability} onChange={(e) => set('disability', e.target.value)}>
                  {FNRH_DISABILITY.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              {form.disability === 'SIM' ? (
                <Field label="Tipo">
                  <select className={inputCls} value={form.disability_type} onChange={(e) => set('disability_type', e.target.value)}>
                    <option value="">—</option>
                    {FNRH_DISABILITY_TYPES.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <Field label="Profissão">
                  <input className={inputCls} value={form.profession} autoComplete="organization-title" onChange={(e) => set('profession', e.target.value)} />
                </Field>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="E-mail" error={fieldErrors.email}>
                <input
                  type="email"
                  className={inputCls}
                  value={form.email}
                  autoComplete="email"
                  placeholder={pf?.email_masked ? `${pf.email_masked} · manter` : ''}
                  onChange={(e) => set('email', e.target.value)}
                />
              </Field>
              <Field label="Telefone / WhatsApp">
                <input
                  type="tel"
                  className={inputCls}
                  value={form.phone}
                  autoComplete="tel"
                  placeholder={pf?.phone_masked ? `${pf.phone_masked} · manter` : '+55 11 90000-0000'}
                  onChange={(e) => set('phone', e.target.value)}
                />
              </Field>
            </div>
            {guestMinor && (
              <div className="space-y-3 rounded-[16px] border border-status-attention-border bg-status-attention-soft/60 p-3.5">
                <p className="text-[13px] text-status-attention-text">Menor de 18 anos: a FNRH pede os dados do responsável.</p>
                <Field label="Nome do responsável *" error={fieldErrors.guardian_name}>
                  <input className={inputCls} value={form.guardian_name} onChange={(e) => set('guardian_name', e.target.value)} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Documento">
                    <select className={inputCls} value={form.guardian_document_type} onChange={(e) => set('guardian_document_type', e.target.value as Form['guardian_document_type'])}>
                      <option value="CPF">CPF</option>
                      <option value="PASSAPORTE">Passaporte</option>
                    </select>
                  </Field>
                  <Field label="Número">
                    <input className={inputCls} value={form.guardian_document_number} onChange={(e) => set('guardian_document_number', e.target.value)} />
                  </Field>
                </div>
              </div>
            )}
            <StepActions onNext={() => void submitDados()} saving={saving} error={error} />
          </StepCard>
        )}

        {/* 2 · Endereço e chegada */}
        {step === 'viagem' && (
          <StepCard icon={MapPin} title="Endereço e chegada">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="CEP" error={fieldErrors.zip_code}>
                <div className="relative">
                  <input
                    className={inputCls}
                    value={form.zip_code}
                    inputMode="numeric"
                    autoComplete="postal-code"
                    placeholder="00000-000"
                    onChange={(e) => set('zip_code', e.target.value)}
                    onBlur={() => void lookup()}
                  />
                  {cepBusy && <Loader2 size={14} strokeWidth={1.5} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-ink-300" />}
                </div>
              </Field>
              <div className="col-span-1 sm:col-span-2">
                <Field label="País de residência">
                  <CountrySelect className={inputCls} value={form.country} onChange={(v) => set('country', v)} />
                </Field>
              </div>
            </div>
            <div className="grid grid-cols-[1fr_96px] gap-3">
              <Field label="Rua">
                <input className={inputCls} value={form.street} autoComplete="address-line1" onChange={(e) => set('street', e.target.value)} />
              </Field>
              <Field label="Número">
                <input className={inputCls} value={form.street_number} onChange={(e) => set('street_number', e.target.value)} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Complemento">
                <input className={inputCls} value={form.complement} autoComplete="address-line2" onChange={(e) => set('complement', e.target.value)} />
              </Field>
              <Field label="Bairro">
                <input className={inputCls} value={form.neighborhood} onChange={(e) => set('neighborhood', e.target.value)} />
              </Field>
            </div>
            <div className="grid grid-cols-[1fr_96px] gap-3">
              <Field label="Cidade">
                <input className={inputCls} value={form.city} autoComplete="address-level2" onChange={(e) => set('city', e.target.value)} />
              </Field>
              <Field label="UF">
                {form.country === 'BR' ? (
                  <select className={inputCls} value={form.state} onChange={(e) => set('state', e.target.value)}>
                    <option value="">—</option>
                    {BR_STATES.map((uf) => (
                      <option key={uf} value={uf}>
                        {uf}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input className={inputCls} value={form.state} maxLength={2} onChange={(e) => set('state', e.target.value.toUpperCase())} />
                )}
              </Field>
            </div>

            <div className="cc-rule !my-2" />
            <StepHeader icon={Plane} title="Sua chegada" />
            <Field label="Hora prevista de chegada" error={fieldErrors.eta} hint={`entrada a partir das ${ctx.settings.checkin_time}`}>
              <div className="flex flex-wrap items-center gap-2">
                {ETA_CHIPS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => set('eta', t)}
                    className={cn(
                      'rounded-full border px-3 py-1.5 font-mono text-[12px] transition-colors duration-mh-fast',
                      form.eta === t ? 'border-sage-500/40 bg-sage-500/10 text-ink-700' : 'border-bone-300 text-ink-400 hover:text-ink-700',
                    )}
                  >
                    {t}
                  </button>
                ))}
                <span className="inline-flex items-center gap-1.5">
                  <Clock size={14} strokeWidth={1.5} className="text-ink-300" />
                  <input type="time" className={cn(inputCls, '!w-[118px]')} value={form.eta} onChange={(e) => set('eta', e.target.value)} />
                </span>
              </div>
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Vindo de">
                <input className={inputCls} value={form.travel_origin_city} placeholder={form.city || 'Cidade'} onChange={(e) => set('travel_origin_city', e.target.value)} />
              </Field>
              <Field label="Motivo">
                <select className={inputCls} value={form.travel_purpose} onChange={(e) => set('travel_purpose', e.target.value)}>
                  {FNRH_PURPOSES.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Transporte">
                <select className={inputCls} value={form.transport} onChange={(e) => set('transport', e.target.value)}>
                  {FNRH_TRANSPORTS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <StepActions onBack={back} onNext={() => void submitViagem()} saving={saving} error={error} />
          </StepCard>
        )}

        {/* 3 · Acompanhantes */}
        {step === 'acompanhantes' && (
          <StepCard
            icon={Users}
            title="Acompanhantes"
            hint={`Reserva para ${ctx.reservation.adults + ctx.reservation.children} ${ctx.reservation.adults + ctx.reservation.children === 1 ? 'pessoa' : 'pessoas'}. Cada hóspede precisa estar na ficha.`}
          >
            {!companionsTouched && (pf?.companions_count ?? 0) > 0 && companions.length === 0 && (
              <p className="rounded-[14px] border border-bone-200 bg-bone-100 px-3.5 py-2.5 text-[13px] text-ink-500">
                {pf?.companions_count} {pf?.companions_count === 1 ? 'acompanhante já informado' : 'acompanhantes já informados'}. Adicione de novo só para alterar.
              </p>
            )}
            {companions.length === 0 ? (
              (pf?.companions_count ?? 0) === 0 && <p className="text-sm text-ink-400">Viaja sozinho? Pode seguir.</p>
            ) : (
              <div className="space-y-2.5">
                {companions.map((c, i) => {
                  const minor = !!c.birth_date && isMinor(c.birth_date, checkInDate)
                  return (
                    <div key={i} className="rounded-[16px] border border-bone-200 bg-bone-100 p-3.5 animate-scale-in">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="mono-label">
                          Hóspede {String(i + 2).padStart(2, '0')}
                          {minor ? ' · menor' : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setCompanionsTouched(true)
                            setCompanions((cs) => cs.filter((_, j) => j !== i))
                          }}
                          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] text-ink-400 transition-colors duration-mh-fast hover:bg-status-alert-soft hover:text-status-alert-text"
                        >
                          <Trash2 size={12} strokeWidth={1.5} /> Remover
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Field label="Nome completo" error={fieldErrors[`c${i}`]}>
                          <input
                            className={inputCls}
                            value={c.full_name}
                            onChange={(e) => setCompanions((cs) => cs.map((x, j) => (j === i ? { ...x, full_name: e.target.value } : x)))}
                          />
                        </Field>
                        <Field label="Documento">
                          <input
                            className={inputCls}
                            value={c.document_number}
                            onChange={(e) => setCompanions((cs) => cs.map((x, j) => (j === i ? { ...x, document_number: e.target.value } : x)))}
                          />
                        </Field>
                        <Field label="Nascimento">
                          <input
                            type="date"
                            className={inputCls}
                            value={c.birth_date}
                            max={new Date().toISOString().slice(0, 10)}
                            onChange={(e) => setCompanions((cs) => cs.map((x, j) => (j === i ? { ...x, birth_date: e.target.value } : x)))}
                          />
                        </Field>
                        <Field label={minor ? 'Parentesco *' : 'Parentesco'}>
                          <select
                            className={inputCls}
                            value={c.relationship}
                            onChange={(e) => setCompanions((cs) => cs.map((x, j) => (j === i ? { ...x, relationship: e.target.value } : x)))}
                          >
                            <option value="">—</option>
                            {RELATIONSHIPS.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.label}
                              </option>
                            ))}
                          </select>
                        </Field>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            {fieldErrors.guardian && <p className="text-[12px] text-status-alert-text">{fieldErrors.guardian}</p>}
            <button
              type="button"
              onClick={() => {
                setCompanionsTouched(true)
                setCompanions((cs) => [...cs, { full_name: '', document_number: '', birth_date: '', relationship: '', is_minor: false }])
              }}
              disabled={companions.length >= 12}
              className="cc-btn-secondary !px-4 !py-2 !text-xs"
            >
              <Plus size={14} strokeWidth={1.5} /> Adicionar acompanhante
            </button>
            <StepActions onBack={back} onNext={() => void submitAcompanhantes()} saving={saving} error={error} />
          </StepCard>
        )}

        {/* 4 · Documento */}
        {step === 'documento' && (
          <StepCard
            icon={IdCard}
            title="Foto do documento"
            hint={ctx.settings.require_document ? 'O hotel pede a foto para agilizar sua chegada.' : 'Opcional. Agiliza a conferência na chegada.'}
          >
            <DocumentCapture
              token={token}
              frontDone={steps.document}
              retentionHours={ctx.settings.document_retention_hours}
              required={ctx.settings.require_document}
              onUploaded={(s) => {
                if (s) setSteps(s)
                else setSteps((x) => ({ ...x, document: true }))
              }}
            />
            <StepActions
              onBack={back}
              onNext={next}
              nextDisabled={ctx.settings.require_document && !steps.document}
              nextLabel={!ctx.settings.require_document && !steps.document ? 'Pular' : undefined}
              saving={false}
              error={null}
            />
          </StepCard>
        )}

        {/* 5 · Termos e assinatura */}
        {step === 'termos' && (
          <StepCard icon={FileSignature} title="Termos e assinatura">
            {steps.signature && (
              <p className="inline-flex items-center gap-1.5 rounded-full border border-sage-500/25 bg-sage-500/[0.08] px-3 py-1.5 text-[12px] text-status-ready-text">
                <Check size={13} strokeWidth={1.5} />
                Assinado{pre?.signed_at ? ` em ${new Date(pre.signed_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}. Assine de novo só se quiser trocar.
              </p>
            )}
            <div
              tabIndex={0}
              aria-label="Termos de hospedagem"
              className="max-h-64 overflow-y-auto whitespace-pre-line rounded-[16px] border border-bone-200 bg-bone-100 px-4 py-3.5 text-[13px] leading-relaxed text-ink-600"
            >
              {ctx.settings.terms_text}
            </div>
            <p className="mono-label">versão {ctx.settings.terms_version} · hash {ctx.settings.terms_sha256.slice(0, 12)}</p>
            <div className="space-y-2">
              <CheckRow checked={acceptTerms} onChange={setAcceptTerms} error={fieldErrors.terms}>
                Li e aceito os termos de hospedagem e as regras da casa.
              </CheckRow>
              <CheckRow checked={acceptPrivacy} onChange={setAcceptPrivacy} error={fieldErrors.privacy}>
                Autorizo o tratamento dos meus dados para a FNRH e a hospedagem (LGPD).
              </CheckRow>
              <CheckRow checked={form.marketing_opt_in} onChange={(v) => set('marketing_opt_in', v)}>
                Quero receber ofertas do hotel por e-mail ou WhatsApp <span className="text-ink-400">(opcional)</span>
              </CheckRow>
            </div>
            <Field label="Nome de quem assina *" error={fieldErrors.signer}>
              <input className={inputCls} value={signerName} autoComplete="name" onChange={(e) => setSignerName(e.target.value)} />
            </Field>
            {ctx.settings.require_signature && (
              <div>
                <SignaturePad onChange={setSignature} disabled={saving} />
                {fieldErrors.signature && <p className="mt-1 text-[12px] text-status-alert-text">{fieldErrors.signature}</p>}
              </div>
            )}
            <StepActions
              onBack={back}
              onNext={() => void submitTermos()}
              nextLabel={ctx.settings.require_signature ? 'Assinar e continuar' : 'Aceitar e continuar'}
              secondary={steps.signature ? { label: 'Manter assinatura', onClick: next } : undefined}
              saving={saving}
              error={error}
            />
          </StepCard>
        )}

        {/* 6 · Pagamento */}
        {step === 'pagamento' && (
          <StepCard icon={CreditCard} title="Pagamento" hint={ctx.payment.required ? 'O hotel pede o pagamento antecipado.' : 'Pague agora e saia sem fila, ou acerte no hotel.'}>
            <CheckinPayment token={token} ctx={ctx} onStatus={onPaymentStatus} />
            <StepActions
              onBack={back}
              onNext={next}
              nextDisabled={ctx.payment.required && !steps.payment}
              nextLabel={!ctx.payment.required && !steps.payment ? 'Pagar no hotel' : undefined}
              saving={false}
              error={null}
            />
          </StepCard>
        )}

        {/* 7 · Revisão */}
        {step === 'revisao' && (
          <StepCard icon={CheckCircle2} title="Revise e conclua">
            <ul className="divide-y divide-bone-200 rounded-[18px] border border-bone-200">
              <ReviewRow
                done={steps.data}
                label="Dados pessoais"
                value={form.full_name || pf?.full_name || '—'}
                onEdit={() => goStep('dados')}
              />
              <ReviewRow done={!!form.eta} label="Chegada prevista" value={form.eta ? `${formatDateBR(ctx.reservation.check_in_date)} · ${form.eta}` : '—'} onEdit={() => goStep('viagem')} />
              <ReviewRow
                done
                label="Acompanhantes"
                value={companions.length ? `${companions.length}` : pf?.companions_count ? `${pf.companions_count}` : 'nenhum'}
                onEdit={() => goStep('acompanhantes')}
              />
              <ReviewRow
                done={steps.document}
                optional={!ctx.settings.require_document}
                label="Documento"
                value={steps.document ? 'foto enviada' : ctx.settings.require_document ? 'pendente' : 'apresentar na chegada'}
                onEdit={() => goStep('documento')}
              />
              <ReviewRow done={steps.signature || (!ctx.settings.require_signature && acceptTerms)} label="Termos" value={steps.signature ? 'assinados' : 'pendente'} onEdit={() => goStep('termos')} />
              {flow.includes('pagamento') && (
                <ReviewRow
                  done={steps.payment}
                  optional={!ctx.payment.required}
                  label="Pagamento"
                  value={
                    steps.payment
                      ? 'confirmado'
                      : ctx.payment.has_due && ctx.payment.show_amounts
                        ? `no hotel · ${formatBRL(ctx.payment.due)}`
                        : 'no hotel'
                  }
                  onEdit={() => goStep('pagamento')}
                />
              )}
            </ul>
            <StepActions onBack={back} onNext={() => void complete()} nextLabel="Concluir check-in" nextIcon={ShieldCheck} saving={saving} error={error} />
          </StepCard>
        )}
      </div>
    </Shell>
  )
}

// ─── Peças de layout ──────────────────────────────────────────────────

function Shell({ children, propertyName }: { children: React.ReactNode; propertyName?: string }) {
  return (
    <div className="relative min-h-screen pb-12">
      <header className="mh-topbar">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-4 px-5 py-3.5 sm:px-6">
          <div className="min-w-0">
            <p className="truncate font-display text-[18px] leading-tight text-ink-700">{propertyName ?? 'Check-in online'}</p>
            <p className="kicker">Check-in online</p>
          </div>
          <span className="mono-label hidden items-center gap-1.5 sm:inline-flex">
            <ShieldCheck size={12} strokeWidth={1.5} />
            conexão segura
          </span>
        </div>
      </header>
      <div className="px-4 pt-8 sm:px-6">{children}</div>
      <div className="mx-auto mt-12 flex max-w-2xl flex-col items-center gap-2 px-4 text-center">
        <Logo size="sm" />
        <p className="mono-label">check-in por Mobius Hotel · seus dados seguem a LGPD</p>
      </div>
    </div>
  )
}

function Notice({ tone, kicker, title, body, code }: { tone: 'ok' | 'info' | 'alert'; kicker: string; title: string; body: string; code?: string }) {
  return (
    <Reveal className="mx-auto max-w-md">
      <div className="glass-strong liquid-edge rounded-[28px] p-8 text-center">
        <span
          className={cn(
            'mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full ring-1 ring-inset',
            tone === 'ok' ? 'bg-sage-500/10 ring-sage-500/20 text-sage-600' : tone === 'alert' ? 'bg-status-alert-soft ring-status-alert-border text-status-alert-text' : 'bg-ink-700/5 ring-bone-300 text-ink-500',
          )}
        >
          {tone === 'ok' ? <CheckCircle2 size={22} strokeWidth={1.5} /> : <AlertCircle size={22} strokeWidth={1.5} />}
        </span>
        <p className="kicker mb-2">{kicker}</p>
        <h1 className="font-display text-[28px] leading-tight text-ink-700">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-400">{body}</p>
        {code && <p className="mono-label mt-5">{code.includes('·') ? code : `código · ${code}`}</p>}
      </div>
    </Reveal>
  )
}

function StepCard({ icon: Icon, title, hint, children }: { icon: typeof User; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="card-luxury space-y-4 p-5 sm:p-6">
      <div>
        <StepHeader icon={Icon} title={title} />
        {hint && <p className="mt-2 text-[13px] leading-relaxed text-ink-400">{hint}</p>}
      </div>
      {children}
    </section>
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

function StepActions({
  onBack, onNext, nextLabel = 'Continuar', nextIcon: NextIcon = ChevronRight, nextDisabled, saving, error, secondary,
}: {
  onBack?: () => void
  onNext: () => void
  nextLabel?: string
  nextIcon?: typeof ChevronRight
  nextDisabled?: boolean
  saving: boolean
  error: string | null
  secondary?: { label: string; onClick: () => void }
}) {
  return (
    <div className="space-y-3 pt-2">
      {error && (
        <div role="alert" className="rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text animate-scale-in">
          {error}
        </div>
      )}
      <div className={cn('flex items-center gap-3', onBack ? 'justify-between' : 'justify-end')}>
        {onBack && (
          <button type="button" onClick={onBack} disabled={saving} className="cc-btn-ghost">
            <ChevronLeft size={14} strokeWidth={1.5} /> Voltar
          </button>
        )}
        <div className="flex items-center gap-2">
          {secondary && (
            <button type="button" onClick={secondary.onClick} disabled={saving} className="cc-btn-ghost !text-xs">
              {secondary.label}
            </button>
          )}
          <button type="button" onClick={onNext} disabled={saving || nextDisabled} className="cc-btn-primary">
            {saving ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
            {saving ? 'Salvando…' : nextLabel}
            {!saving && <NextIcon size={14} strokeWidth={1.5} />}
          </button>
        </div>
      </div>
    </div>
  )
}

function ReviewRow({ done, optional, label, value, onEdit }: { done: boolean; optional?: boolean; label: string; value: string; onEdit: () => void }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span
        className={cn(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
          done ? 'bg-sage-500/15 text-sage-600' : optional ? 'bg-ink-700/5 text-ink-300' : 'bg-status-attention-soft text-status-attention-text',
        )}
      >
        {done ? <Check size={12} strokeWidth={1.5} /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-ink-700">{label}</p>
        <p className="mono-label truncate">{value}</p>
      </div>
      <button type="button" onClick={onEdit} className="rounded-full px-2 py-1 text-[11px] text-ink-400 transition-colors hover:text-ink-700">
        Editar
      </button>
    </li>
  )
}

function CheckRow({ checked, onChange, error, children }: { checked: boolean; onChange: (v: boolean) => void; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label
        className={cn(
          'flex cursor-pointer items-start gap-3 rounded-[14px] border px-3.5 py-3 transition-colors duration-mh-fast',
          checked ? 'border-sage-500/30 bg-sage-500/[0.07]' : error ? 'border-alert-soft/60' : 'border-bone-200 hover:bg-ink-700/[0.03] dark:hover:bg-bone-100/[0.04]',
        )}
      >
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-clay-500" />
        <span className="text-sm leading-snug text-ink-700">{children}</span>
      </label>
      {error && <p className="mt-1 text-[12px] text-status-alert-text">{error}</p>}
    </div>
  )
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="cc-label">
        {label}
        {hint && <span className="ml-1 normal-case tracking-normal text-ink-300">· {hint}</span>}
      </span>
      {children}
      {error && <span className="mt-1 block text-[12px] text-status-alert-text">{error}</span>}
    </label>
  )
}

function CountrySelect({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const known = COMMON_COUNTRIES.some((c) => c.id === value)
  return (
    <select className={className} value={value} onChange={(e) => onChange(e.target.value)}>
      {!known && value && <option value={value}>{value}</option>}
      {COMMON_COUNTRIES.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}
        </option>
      ))}
    </select>
  )
}
