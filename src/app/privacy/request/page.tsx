'use client'

/**
 * /privacy/request?hotel=<property_id> — pedido LGPD do hóspede, sem login.
 *
 * O titular escolhe o direito (Art. 18), informa nome e e-mail e recebe um
 * link de verificação por e-mail. A solicitação só entra na fila do hotel
 * como verificada depois do clique. Envio via /api/privacy/request.
 */

import { Suspense, useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowRight, CheckCircle2, Loader2, Mail, ShieldCheck } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { Reveal } from '@/components/fx/Motion'
import { EmptyState } from '@/components/shared/EmptyState'
import { SmartLoader } from '@/components/loading/SmartLoader'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { REQUEST_TYPE_ARTICLE, REQUEST_TYPE_LABEL, fmtDate, type PrivacyRequestType } from '@/lib/crm/labels'

const TYPE_HINT: Record<PrivacyRequestType, string> = {
  access: 'Saber quais dados o hotel guarda sobre você.',
  export: 'Receber uma cópia dos seus dados em arquivo.',
  correction: 'Corrigir dados incompletos ou errados.',
  deletion: 'Apagar seus dados, salvo o que a lei obriga a guardar.',
  consent_withdrawal: 'Parar de receber ofertas e comunicações.',
  sharing_info: 'Saber com quem seus dados foram compartilhados.',
}

type Hotel = { ok: boolean; id?: string; name?: string; legal_name?: string | null; location?: string | null }
type Done = { protocol: string | null; due_at?: string; hotel_name?: string; verification: 'sent' | 'manual' }

function RequestForm() {
  const { tt } = useTheme()
  const params = useSearchParams()
  const hotelId = params.get('hotel') ?? ''

  const [hotel, setHotel] = useState<Hotel | null>(null)
  const [type, setType] = useState<PrivacyRequestType>('access')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [documentId, setDocumentId] = useState('')
  const [details, setDetails] = useState('')
  const [website, setWebsite] = useState('')
  const [holder, setHolder] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)

  useEffect(() => {
    if (!hotelId) {
      setHotel({ ok: false })
      return
    }
    let cancelled = false
    supabase.rpc('privacy_public_hotel', { p_property_id: hotelId }).then(({ data, error: err }) => {
      if (!cancelled) setHotel(err || !data ? { ok: false } : (data as Hotel))
    })
    return () => { cancelled = true }
  }, [hotelId])

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (submitting) return
    if (name.trim().length < 3) return setError(tt('privacyForm.nameRequired', 'Informe seu nome completo.'))
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setError(tt('privacyForm.emailRequired', 'Informe um e-mail válido.'))
    if (!holder) return setError(tt('privacyForm.holderRequired', 'Confirme que você é o titular ou seu representante.'))
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/privacy/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hotel: hotelId, type, name, email, phone, document: documentId, details, website }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) {
        setError(json.error ?? tt('privacyForm.failed', 'Não foi possível enviar. Tente de novo em um momento.'))
        return
      }
      setDone(json as Done)
    } catch {
      setError(tt('privacyForm.failed', 'Não foi possível enviar. Tente de novo em um momento.'))
    } finally {
      setSubmitting(false)
    }
  }

  if (!hotel) return <SmartLoader />

  return (
    <div className="min-h-screen bg-bone-50 dark:bg-ink-700">
      <div className="mx-auto max-w-5xl px-5 py-10 lg:py-16">
        <div className="flex items-center justify-between mb-10">
          <Logo variant="primary" theme="ink" size={30} />
          <Link href="/privacy" className="text-xs text-ink-400 hover:text-clay-500">{tt('privacyForm.policy', 'Política de privacidade')}</Link>
        </div>

        {!hotel.ok ? (
          <div className="glass-strong rounded-[28px]">
            <EmptyState title={tt('privacyForm.noHotel', 'Hotel não encontrado.')} description={tt('privacyForm.noHotelDesc', 'Use o link enviado pelo hotel ou peça na recepção.')} />
          </div>
        ) : done ? (
          <Reveal className="mx-auto max-w-lg">
            <div className="glass-strong liquid-edge rounded-[28px] p-8 space-y-5 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full glass-subtle text-sage-500">
                {done.verification === 'sent' ? <Mail size={22} strokeWidth={1.5} /> : <CheckCircle2 size={22} strokeWidth={1.5} />}
              </span>
              <h1 className="font-display text-[30px] leading-tight text-ink-700">
                {done.verification === 'sent' ? tt('privacyForm.checkEmail', 'Confira seu e-mail.') : tt('privacyForm.received', 'Pedido recebido.')}
              </h1>
              <p className="text-sm text-ink-500 leading-relaxed">
                {done.verification === 'sent'
                  ? tt('privacyForm.checkEmailText', 'Enviamos um link de confirmação. Abra em até 72 horas para validar o pedido.')
                  : tt('privacyForm.manualText', 'A equipe do hotel vai confirmar sua identidade pelo contato informado.')}
              </p>
              {done.protocol ? (
                <div className="glass-subtle rounded-[14px] px-4 py-3">
                  <p className="mono-label">{tt('privacyForm.protocol', 'Protocolo')}</p>
                  <p className="font-mono text-lg text-ink-700 mt-1">{done.protocol}</p>
                  {done.due_at ? <p className="mono-label mt-2">{tt('privacyForm.answerBy', 'resposta até')} {fmtDate(done.due_at)}</p> : null}
                </div>
              ) : null}
              <p className="mono-label">{done.hotel_name ?? hotel.name}</p>
            </div>
          </Reveal>
        ) : (
          <div className="grid gap-10 lg:grid-cols-[1fr_1.15fr] lg:items-start">
            <Reveal>
              <p className="kicker mb-3">{tt('privacyForm.kicker', 'Seus dados · LGPD')}</p>
              <h1 className="font-display text-[36px] lg:text-[48px] leading-[1.04] tracking-[-0.025em] text-ink-700">
                {tt('privacyForm.title', 'Seus dados no')} <span className="text-clay-500">{hotel.name}</span>.
              </h1>
              <p className="mt-5 text-[15px] leading-relaxed text-ink-500 max-w-md">
                {tt('privacyForm.intro', 'Peça acesso, cópia, correção ou exclusão. Respondemos em até 15 dias, como prevê a Lei 13.709/2018.')}
              </p>
              <ul className="mt-8 space-y-3 text-sm text-ink-500">
                <li className="flex gap-3"><ShieldCheck size={16} strokeWidth={1.5} className="text-sage-500 mt-0.5 shrink-0" />{tt('privacyForm.b1', 'Confirmamos por e-mail que o pedido é seu.')}</li>
                <li className="flex gap-3"><ShieldCheck size={16} strokeWidth={1.5} className="text-sage-500 mt-0.5 shrink-0" />{tt('privacyForm.b2', 'Notas fiscais e a ficha de hóspede ficam pelo prazo legal.')}</li>
                <li className="flex gap-3"><ShieldCheck size={16} strokeWidth={1.5} className="text-sage-500 mt-0.5 shrink-0" />{tt('privacyForm.b3', 'Você recebe um protocolo para acompanhar.')}</li>
              </ul>
              {hotel.legal_name ? <p className="mono-label mt-8">{tt('privacyForm.controller', 'controlador')} · {hotel.legal_name}</p> : null}
            </Reveal>

            <Reveal delay={0.1}>
              {error ? (
                <div role="alert" className="mb-4 rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text">{error}</div>
              ) : null}
              <form onSubmit={submit} noValidate className="glass-strong liquid-edge rounded-[28px] p-6 lg:p-7 space-y-5">
                <fieldset className="space-y-2">
                  <legend className="cc-label mb-1">{tt('privacyForm.what', 'O que você quer fazer')}</legend>
                  <div className="grid gap-2 sm:grid-cols-2" role="radiogroup">
                    {(Object.keys(REQUEST_TYPE_LABEL) as PrivacyRequestType[]).map((t) => (
                      <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}
                        className={cn('text-left rounded-[14px] border px-3 py-2.5 transition duration-domus-fast ease-domus',
                          type === t ? 'border-sage-500 bg-sage-50 dark:bg-sage-600/20' : 'border-bone-300 dark:border-white/10 hover:border-ink-200')}>
                        <p className="text-sm text-ink-700">{tt(`privacyForm.type.${t}`, REQUEST_TYPE_LABEL[t])}</p>
                        <p className="text-[11px] text-ink-400 mt-0.5 leading-snug">{tt(`privacyForm.hint.${t}`, TYPE_HINT[t])}</p>
                        <p className="mono-label mt-1 !text-[10px]">{REQUEST_TYPE_ARTICLE[t]}</p>
                      </button>
                    ))}
                  </div>
                </fieldset>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <label className="cc-label" htmlFor="pf-name">{tt('privacyForm.name', 'Nome completo')}</label>
                    <input id="pf-name" className="input w-full" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
                  </div>
                  <div className="space-y-1.5">
                    <label className="cc-label" htmlFor="pf-email">E-mail</label>
                    <input id="pf-email" type="email" className="input w-full" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                  </div>
                  <div className="space-y-1.5">
                    <label className="cc-label" htmlFor="pf-phone">{tt('privacyForm.phone', 'Telefone (opcional)')}</label>
                    <input id="pf-phone" className="input w-full" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <label className="cc-label" htmlFor="pf-doc">{tt('privacyForm.document', 'CPF ou passaporte usado na reserva (opcional)')}</label>
                    <input id="pf-doc" className="input w-full" value={documentId} onChange={(e) => setDocumentId(e.target.value)} />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <label className="cc-label" htmlFor="pf-details">{type === 'correction' ? tt('privacyForm.whatToFix', 'O que precisa ser corrigido') : tt('privacyForm.details', 'Detalhes (opcional)')}</label>
                    <textarea id="pf-details" rows={3} className="input w-full" value={details} onChange={(e) => setDetails(e.target.value)} />
                  </div>
                </div>

                {/* Armadilha para robôs: invisível para pessoas. */}
                <div className="hidden" aria-hidden>
                  <label htmlFor="pf-website">Website</label>
                  <input id="pf-website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
                </div>

                <label className="flex items-start gap-2 text-xs text-ink-500">
                  <input type="checkbox" className="mt-0.5" checked={holder} onChange={(e) => setHolder(e.target.checked)} />
                  {tt('privacyForm.holder', 'Sou o titular dos dados ou seu representante legal.')}
                </label>

                <button type="submit" disabled={submitting} className="cc-btn-primary w-full !py-3.5">
                  {submitting ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> : <ArrowRight size={16} strokeWidth={1.5} />}
                  {tt('privacyForm.submit', 'Enviar pedido')}
                </button>
              </form>
            </Reveal>
          </div>
        )}
      </div>
    </div>
  )
}

export default function PrivacyRequestPage() {
  return (
    <Suspense fallback={<SmartLoader />}>
      <RequestForm />
    </Suspense>
  )
}
