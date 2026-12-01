'use client'

/**
 * /book/[slug]/manage — "Minha reserva": abre a reserva salva neste
 * aparelho ou pede o link por código + e-mail (enviado ao contato da
 * reserva; a resposta é sempre a mesma, sem revelar se a reserva existe).
 */
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { ArrowRight, CalendarCheck, Loader2, Mail } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { Reveal } from '@/components/fx/Motion'
import type { EnginePublic, EngineUnavailable } from '@/lib/booking/types'
import { BookingFooter, BookingTopbar, accentVars } from '@/components/booking/BookingChrome'
import { errorText, fetchEngine, lastBooking, postJson } from '@/components/booking/engine-client'

export default function ManageLookupPage() {
  const { slug } = useParams<{ slug: string }>()
  const { tt } = useTheme()
  const [config, setConfig] = useState<EnginePublic | EngineUnavailable | null>(null)
  const [saved, setSaved] = useState<{ token: string; code: string } | null>(null)
  const [code, setCode] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    setSaved(lastBooking(slug))
    void fetchEngine(slug).then(setConfig)
  }, [slug])

  const name = config?.ok ? config.property.name : config?.property?.name ?? tt('book.kicker', 'Reserva direta')
  const accent = config?.ok ? config.engine.accent_color : config?.engine?.accent_color
  const publicSlug = config?.ok ? config.engine.slug : slug

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
    const res = await postJson<{ message?: string }>(`/api/book/${encodeURIComponent(slug)}/lookup`, { code, email })
    setBusy(false)
    setMessage(
      res.ok
        ? { ok: true, text: tt('book.lookup.sent', 'Se os dados conferirem, enviamos o link para o e-mail da reserva.') }
        : { ok: false, text: res.message ?? errorText(res.error, tt) },
    )
  }

  return (
    <div className="relative min-h-screen" style={accentVars(accent)}>
      <BookingTopbar slug={publicSlug} name={name} logoUrl={config?.ok ? config.engine.logo_url : config?.engine?.logo_url} />
      <main className="mx-auto max-w-xl px-4 pt-10 sm:px-6 lg:pt-16">
        <Reveal>
          <p className="kicker mb-2">{tt('book.manage.kicker', 'Minha reserva')}</p>
          <h1 className="font-display text-[36px] leading-[1.05] tracking-[-0.025em] text-ink-700 sm:text-[44px]">
            {tt('book.lookup.title', 'Encontre sua reserva.')}
          </h1>
          <p className="mt-3 text-sm text-ink-400">
            {tt('book.lookup.desc', 'Ver, alterar dados, pagar ou cancelar dentro da política.')}
          </p>
        </Reveal>

        {saved && (
          <a
            href={`/book/${publicSlug}/manage/${saved.token}`}
            className="card-luxury hover-lift mt-8 flex items-center justify-between gap-4 p-5"
          >
            <span className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-sage-500/10 text-sage-600">
                <CalendarCheck size={18} strokeWidth={1.5} />
              </span>
              <span>
                <span className="block text-sm text-ink-400">{tt('book.lookup.onDevice', 'Neste aparelho')}</span>
                <span className="block font-mono text-[15px] text-ink-700">{saved.code}</span>
              </span>
            </span>
            <ArrowRight size={16} strokeWidth={1.5} className="text-ink-400" />
          </a>
        )}

        <form onSubmit={submit} className="glass-strong liquid-edge mt-6 space-y-4 rounded-[24px] p-5 sm:p-6">
          <label className="block">
            <span className="cc-label">{tt('book.lookup.code', 'Código da reserva')}</span>
            <input
              className="cc-input font-mono uppercase"
              placeholder="MH0123"
              required
              maxLength={20}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
          </label>
          <label className="block">
            <span className="cc-label">{tt('book.lookup.email', 'E-mail usado na reserva')}</span>
            <input className="cc-input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {message && (
            <p
              role="status"
              className={
                message.ok
                  ? 'rounded-[14px] bg-status-ready-soft px-3 py-2 text-sm text-status-ready-text'
                  : 'rounded-[14px] bg-status-alert-soft px-3 py-2 text-sm text-status-alert-text'
              }
            >
              {message.text}
            </p>
          )}
          <button type="submit" disabled={busy} className="cc-btn-primary h-12 w-full !text-[15px]">
            {busy ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> : <Mail size={16} strokeWidth={1.5} />}
            {tt('book.lookup.submit', 'Receber o link por e-mail')}
          </button>
        </form>
      </main>
      <BookingFooter
        legal={{
          name,
          legalName: config?.ok ? config.hotel.legal_name : null,
          cnpj: config?.ok ? config.hotel.cnpj : null,
          address: config?.ok ? config.hotel.address : null,
          phone: config?.ok ? config.engine.contact_phone : config?.engine?.contact_phone,
          email: config?.ok ? config.engine.contact_email : config?.engine?.contact_email,
        }}
      />
    </div>
  )
}
