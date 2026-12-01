'use client'

/**
 * Checkout do motor: extras, dados do hóspede, forma de pagamento (sinal ou
 * total · Pix ou cartão), políticas por quarto e aceite (CDC / Decreto
 * 7.962: fornecedor identificado, resumo do contrato, preço total com
 * taxas, direito de arrependimento). O total enviado é conferido no
 * servidor; se mudou, a tela mostra o novo valor antes de cobrar.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import * as Icons from 'lucide-react'
import { ArrowLeft, Clock, CreditCard, Loader2, Lock, Minus, Plus, QrCode, ShieldCheck, ShieldOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { formatBRL, formatDateTime, formatLongDate, mealPlanLabel } from '@/lib/booking/format'
import type { Attribution, EnginePublic, EngineExtra, Quote } from '@/lib/booking/types'
import { errorText, newIdempotencyKey, postJson } from './engine-client'
import { TurnstileWidget, useTurnstile } from './Turnstile'

type Hold = { token: string; expiresAt: string; quote: Quote }

function ExtraIcon({ name }: { name: string }) {
  const Cmp = (Icons as unknown as Record<string, Icons.LucideIcon>)[name] ?? Icons.Sparkles
  return <Cmp size={18} strokeWidth={1.5} />
}

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function useCountdown(iso: string) {
  const [left, setLeft] = useState(() => new Date(iso).getTime() - Date.now())
  useEffect(() => {
    const t = setInterval(() => setLeft(new Date(iso).getTime() - Date.now()), 1000)
    return () => clearInterval(t)
  }, [iso])
  return left
}

export function CheckoutPanel({
  slug,
  config,
  hold,
  onBack,
  onDone,
  onQuote,
}: {
  slug: string
  config: EnginePublic
  hold: Hold
  attribution: Attribution
  onBack: () => void
  onDone: (token: string, code: string) => void
  onQuote: (q: Quote) => void
}) {
  const { tt, language } = useTheme()
  const engine = config.engine
  const quote = hold.quote
  const left = useCountdown(hold.expiresAt)
  const idemKey = useRef<string>('')
  useEffect(() => {
    idemKey.current = newIdempotencyKey()
  }, [hold.token])

  const [extras, setExtras] = useState<Record<string, number>>({})
  const [guest, setGuest] = useState({ name: '', email: '', phone: '', document: '' })
  const [arrival, setArrival] = useState('')
  const [requests, setRequests] = useState('')
  const [option, setOption] = useState<'deposit' | 'full'>(engine.payment_mode === 'deposit' ? 'deposit' : 'full')
  const [method, setMethod] = useState<'pix' | 'card'>(engine.payment_methods[0] ?? 'pix')
  const [terms, setTerms] = useState(false)
  const [optIn, setOptIn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const captcha = useTurnstile()

  const meals = useMemo(() => new Set(quote.rooms.map((r) => r.meal_plan)), [quote.rooms])
  const offeredExtras = useMemo(
    () => config.extras.filter((x) => !x.only_meal_plans || x.only_meal_plans.some((m) => meals.has(m))),
    [config.extras, meals],
  )

  const extraAmount = (x: EngineExtra, qty: number) => {
    const guests = x.only_meal_plans
      ? quote.rooms.filter((r) => x.only_meal_plans!.includes(r.meal_plan)).reduce((s, r) => s + r.adults + r.children, 0)
      : quote.guests
    const mult =
      x.pricing === 'per_night' ? quote.nights : x.pricing === 'per_guest' ? guests : x.pricing === 'per_guest_night' ? guests * quote.nights : 1
    return round2(x.price * qty * mult)
  }

  const extrasLines = offeredExtras
    .filter((x) => (extras[x.id] ?? 0) > 0)
    .map((x) => ({ x, qty: extras[x.id], amount: extraAmount(x, extras[x.id]) }))
  const extrasTotal = round2(extrasLines.reduce((s, l) => s + l.amount, 0))
  const extrasFee = round2((extrasTotal * quote.totals.fee_pct) / 100)
  const roomsFee = round2(quote.rooms.reduce((s, r) => s + r.fee, 0))
  const total = round2(quote.totals.rooms_net + roomsFee + extrasTotal + extrasFee)
  const deposit = engine.deposit_pct >= 100 ? total : round2((total * engine.deposit_pct) / 100)
  const dueNow = option === 'deposit' ? deposit : total
  const expired = left <= 0

  const pricingLabel = (x: EngineExtra) =>
    x.pricing === 'per_night'
      ? tt('book.extra.perNight', 'por noite')
      : x.pricing === 'per_guest'
        ? tt('book.extra.perGuest', 'por hóspede')
        : x.pricing === 'per_guest_night'
          ? tt('book.extra.perGuestNight', 'por hóspede/noite')
          : tt('book.extra.perStay', 'por estadia')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!terms) {
      setError(errorText('terms_required', tt))
      return
    }
    if (captcha.enabled && !captcha.token) {
      setError(errorText('captcha_pending', tt))
      return
    }
    const captchaToken = captcha.consume()
    setBusy(true)
    const res = await postJson<{
      booking?: { token: string; code: string }
      quote?: Quote
      value?: number
    }>(`/api/book/${encodeURIComponent(slug)}/checkout`, {
      idempotency_key: idemKey.current,
      hold_token: hold.token,
      expected_total: total,
      guest: {
        name: guest.name,
        email: guest.email,
        phone: guest.phone || null,
        document_type: guest.document ? 'cpf' : null,
        document_number: guest.document || null,
        country: 'BR',
      },
      extras: extrasLines.map((l) => ({ id: l.x.id, qty: l.qty })),
      arrival_time: arrival || null,
      special_requests: requests || null,
      payment_option: option,
      payment_method: method,
      terms_accepted: terms,
      marketing_opt_in: optIn,
      captcha_token: captchaToken,
    })
    setBusy(false)
    if (res.ok && res.booking) {
      onDone(res.booking.token, res.booking.code)
      return
    }
    if (res.error === 'price_changed' && res.quote) {
      onQuote(res.quote)
      idemKey.current = newIdempotencyKey()
    }
    setError(errorText(res.error, tt, res.value))
  }

  const mm = Math.max(0, Math.floor(left / 60000))
  const ss = Math.max(0, Math.floor((left % 60000) / 1000))
  const withdrawalNote =
    engine.withdrawal_days > 0
      ? tt('book.checkout.withdrawal', 'Direito de arrependimento: cancelamento sem custo em até {n} dias da compra, antes do check-in (CDC, art. 49).').replace(
          '{n}',
          String(engine.withdrawal_days),
        )
      : null

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-start">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={onBack} className="cc-btn-ghost !px-3 !py-1.5 !text-xs">
            <ArrowLeft size={14} strokeWidth={1.5} />
            {tt('book.checkout.back', 'Alterar quartos')}
          </button>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[11px]',
              expired ? 'bg-status-alert-soft text-status-alert-text' : 'bg-bone-100 text-ink-500 dark:bg-bone-100/10',
            )}
            role="timer"
          >
            <Clock size={12} strokeWidth={1.5} />
            {expired
              ? tt('book.checkout.holdExpired', 'seleção expirada · confirmamos a disponibilidade ao concluir')
              : tt('book.checkout.holdLeft', 'quartos reservados por {t}').replace('{t}', `${mm}:${String(ss).padStart(2, '0')}`)}
          </span>
        </div>

        {offeredExtras.length > 0 && (
          <section className="card-luxury p-5 sm:p-6">
            <p className="kicker mb-1">{tt('book.checkout.extrasKicker', 'Extras')}</p>
            <h2 className="font-display text-[24px] leading-tight text-ink-700">{tt('book.checkout.extrasTitle', 'Deixe a estadia do seu jeito.')}</h2>
            <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
              {offeredExtras.map((x) => {
                const qty = extras[x.id] ?? 0
                return (
                  <li
                    key={x.id}
                    className={cn(
                      'flex gap-3 rounded-[16px] border border-bone-200/80 p-3.5 transition-colors duration-mh-fast',
                      qty > 0 && 'border-[color:var(--book-accent,#BF5216)]/40 bg-[rgba(var(--book-accent-rgb,191,82,22),0.05)]',
                    )}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bone-100 text-sage-600 dark:bg-bone-100/10">
                      <ExtraIcon name={x.icon} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-ink-700">{x.name}</p>
                      {x.description && <p className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-ink-400">{x.description}</p>}
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <p className="text-[12px] text-ink-500">
                          <span className="font-medium tabular-nums text-ink-700">{formatBRL(x.price)}</span> · {pricingLabel(x)}
                        </p>
                        {qty === 0 ? (
                          <button
                            type="button"
                            onClick={() => setExtras({ ...extras, [x.id]: 1 })}
                            className="cc-btn-secondary !px-3 !py-1 !text-xs"
                          >
                            <Plus size={12} strokeWidth={1.5} />
                            {tt('book.checkout.add', 'Incluir')}
                          </button>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setExtras({ ...extras, [x.id]: qty - 1 })}
                              aria-label={tt('book.checkout.less', 'Menos')}
                              className="tap-press flex h-7 w-7 items-center justify-center rounded-full text-ink-500 hover:bg-ink-700/5"
                            >
                              <Minus size={12} strokeWidth={1.5} />
                            </button>
                            <span className="min-w-[2ch] text-center text-sm tabular-nums">{qty}</span>
                            <button
                              type="button"
                              onClick={() => setExtras({ ...extras, [x.id]: Math.min(x.max_qty, qty + 1) })}
                              disabled={qty >= x.max_qty}
                              aria-label={tt('book.checkout.more', 'Mais')}
                              className="tap-press flex h-7 w-7 items-center justify-center rounded-full text-ink-500 hover:bg-ink-700/5 disabled:opacity-30"
                            >
                              <Plus size={12} strokeWidth={1.5} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        <section className="card-luxury p-5 sm:p-6">
          <p className="kicker mb-1">{tt('book.checkout.guestKicker', 'Hóspede responsável')}</p>
          <h2 className="font-display text-[24px] leading-tight text-ink-700">{tt('book.checkout.guestTitle', 'Seus dados.')}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className="cc-label">{tt('book.checkout.name', 'Nome completo')}</span>
              <input
                className="cc-input"
                required
                autoComplete="name"
                value={guest.name}
                onChange={(e) => setGuest({ ...guest, name: e.target.value })}
              />
            </label>
            <label>
              <span className="cc-label">{tt('book.checkout.email', 'E-mail')}</span>
              <input
                className="cc-input"
                type="email"
                required
                autoComplete="email"
                value={guest.email}
                onChange={(e) => setGuest({ ...guest, email: e.target.value })}
              />
            </label>
            <label>
              <span className="cc-label">{tt('book.checkout.phone', 'Celular com DDD')}</span>
              <input
                className="cc-input"
                type="tel"
                autoComplete="tel"
                placeholder="(11) 98765-4321"
                value={guest.phone}
                onChange={(e) => setGuest({ ...guest, phone: e.target.value })}
              />
            </label>
            <label>
              <span className="cc-label">{tt('book.checkout.cpf', 'CPF (opcional, para a nota fiscal)')}</span>
              <input
                className="cc-input"
                inputMode="numeric"
                value={guest.document}
                onChange={(e) => setGuest({ ...guest, document: e.target.value })}
              />
            </label>
            <label>
              <span className="cc-label">{tt('book.checkout.arrival', 'Previsão de chegada')}</span>
              <select className="cc-input" value={arrival} onChange={(e) => setArrival(e.target.value)}>
                <option value="">{tt('book.checkout.arrivalUnknown', 'Ainda não sei')}</option>
                {Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`).map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </label>
            <label className="sm:col-span-2">
              <span className="cc-label">{tt('book.checkout.requests', 'Pedidos especiais')}</span>
              <textarea
                className="cc-input min-h-[84px]"
                maxLength={1000}
                placeholder={tt('book.checkout.requestsHint', 'Berço, andar alto, aniversário…')}
                value={requests}
                onChange={(e) => setRequests(e.target.value)}
              />
            </label>
          </div>
        </section>

        <section className="card-luxury p-5 sm:p-6">
          <p className="kicker mb-1">{tt('book.checkout.payKicker', 'Pagamento')}</p>
          <h2 className="font-display text-[24px] leading-tight text-ink-700">{tt('book.checkout.payTitle', 'Como prefere pagar.')}</h2>
          {engine.payment_mode === 'choice' && (
            <div className="mt-4 grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label={tt('book.checkout.option', 'Valor')}>
              {(['deposit', 'full'] as const).map((o) => (
                <button
                  key={o}
                  type="button"
                  role="radio"
                  aria-checked={option === o}
                  onClick={() => setOption(o)}
                  className={cn(
                    'rounded-[16px] border p-4 text-left transition-colors duration-mh-fast',
                    option === o
                      ? 'border-[color:var(--book-accent,#BF5216)] bg-[rgba(var(--book-accent-rgb,191,82,22),0.06)]'
                      : 'border-bone-200 hover:border-ink-300/40',
                  )}
                >
                  <p className="text-sm font-medium text-ink-700">
                    {o === 'deposit'
                      ? tt('book.checkout.deposit', 'Sinal de {p}%').replace('{p}', String(Number(engine.deposit_pct)))
                      : tt('book.checkout.full', 'Valor total')}
                  </p>
                  <p className="mt-1 font-display text-[22px] tabular-nums text-ink-700">{formatBRL(o === 'deposit' ? deposit : total)}</p>
                  <p className="mt-1 text-[12px] text-ink-400">
                    {o === 'deposit'
                      ? tt('book.checkout.depositHint', 'Saldo de {v} no check-in').replace('{v}', formatBRL(round2(total - deposit)))
                      : tt('book.checkout.fullHint', 'Nada a pagar na chegada')}
                  </p>
                </button>
              ))}
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label={tt('book.checkout.method', 'Forma de pagamento')}>
            {engine.payment_methods.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={method === m}
                onClick={() => setMethod(m)}
                className={cn(
                  'inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm transition-colors duration-mh-fast',
                  method === m
                    ? 'border-[color:var(--book-accent,#BF5216)] bg-[rgba(var(--book-accent-rgb,191,82,22),0.08)] text-ink-700'
                    : 'border-bone-200 text-ink-500 hover:border-ink-300/40',
                )}
              >
                {m === 'pix' ? <QrCode size={16} strokeWidth={1.5} /> : <CreditCard size={16} strokeWidth={1.5} />}
                {m === 'pix' ? tt('book.checkout.pix', 'Pix') : tt('book.checkout.card', 'Cartão de crédito')}
              </button>
            ))}
          </div>
          <p className="mt-3 text-[12px] text-ink-400">
            {method === 'pix'
              ? tt('book.checkout.pixHint', 'Você recebe o QR Code na próxima tela. A confirmação chega em segundos.')
              : tt('book.checkout.cardHint', 'Você conclui no ambiente seguro do meio de pagamento, com parcelamento quando disponível.')}
          </p>
        </section>

        <section className="card-luxury p-5 sm:p-6">
          <p className="kicker mb-1">{tt('book.checkout.policiesKicker', 'Condições')}</p>
          <h2 className="font-display text-[24px] leading-tight text-ink-700">{tt('book.checkout.policiesTitle', 'Antes de confirmar.')}</h2>
          <ul className="mt-4 space-y-3">
            {quote.rooms.map((r) => (
              <li key={r.index} className="flex gap-3 text-sm">
                {r.policy.refundable ? (
                  <ShieldCheck size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-sage-600" />
                ) : (
                  <ShieldOff size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-400" />
                )}
                <div>
                  <p className="font-medium text-ink-700">
                    {r.room_type_name} · {r.package_name ?? r.rate_plan_name}
                  </p>
                  <p className="text-ink-400">
                    {r.policy.refundable && r.policy.free_until
                      ? tt('book.checkout.policyFree', 'Cancelamento grátis até {d}. Depois, multa de {p}% do quarto.')
                          .replace('{d}', formatDateTime(r.policy.free_until, language))
                          .replace('{p}', String(Number(r.policy.late_cancel_fee_pct)))
                      : r.policy.description ?? tt('book.offer.nonRefundable', 'Não reembolsável')}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {withdrawalNote && <p className="mt-4 text-[12px] leading-relaxed text-ink-400">{withdrawalNote}</p>}
          <p className="mt-2 text-[12px] leading-relaxed text-ink-400">
            {tt('book.checkout.times', 'Check-in a partir das {in} · check-out até {out}.')
              .replace('{in}', config.hotel.check_in_time)
              .replace('{out}', config.hotel.check_out_time)}{' '}
            {engine.terms_text}
          </p>
          <label className="mt-5 flex cursor-pointer items-start gap-3 text-sm text-ink-700">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[color:var(--book-accent,#BF5216)]"
              checked={terms}
              onChange={(e) => setTerms(e.target.checked)}
            />
            <span>
              {tt('book.checkout.terms', 'Li e aceito as condições da reserva, a política de cancelamento e o tratamento dos meus dados para esta estadia.')}
            </span>
          </label>
          <label className="mt-3 flex cursor-pointer items-start gap-3 text-sm text-ink-500">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[color:var(--book-accent,#BF5216)]"
              checked={optIn}
              onChange={(e) => setOptIn(e.target.checked)}
            />
            <span>{tt('book.checkout.optIn', 'Quero receber ofertas do hotel por e-mail (opcional).')}</span>
          </label>
        </section>
      </div>

      <aside className="lg:sticky lg:top-20">
        <div className="glass-strong liquid-edge rounded-[24px] p-5 sm:p-6">
          <p className="kicker mb-2">{tt('book.summary.kicker', 'Resumo')}</p>
          <p className="font-display text-[20px] leading-tight text-ink-700">
            {formatLongDate(quote.check_in, language)} → {formatLongDate(quote.check_out, language)}
          </p>
          <p className="mono-label mt-1">
            {quote.nights} {quote.nights === 1 ? tt('book.night', 'noite') : tt('book.nights', 'noites')} · {quote.guests}{' '}
            {quote.guests === 1 ? tt('book.guest', 'hóspede') : tt('book.guests', 'hóspedes')}
          </p>
          <ul className="mt-4 space-y-2.5 border-t border-bone-200 pt-4 text-sm">
            {quote.rooms.map((r) => (
              <li key={r.index} className="flex justify-between gap-3">
                <span className="min-w-0 text-ink-500">
                  <span className="text-ink-700">{r.room_type_name}</span>
                  <span className="block text-[12px]">
                    {r.package_name ?? r.rate_plan_name} · {mealPlanLabel(r.meal_plan, tt)}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-ink-700">{formatBRL(r.subtotal)}</span>
              </li>
            ))}
            {quote.totals.discount > 0 && (
              <li className="flex justify-between gap-3 text-sage-700 dark:text-sage-300">
                <span>
                  {quote.promo?.status === 'applied' && quote.promo.kind === 'promo'
                    ? tt('book.summary.promo', 'Código {c}').replace('{c}', quote.promo.code)
                    : tt('book.summary.discount', 'Desconto do pacote')}
                </span>
                <span className="tabular-nums">−{formatBRL(quote.totals.discount)}</span>
              </li>
            )}
            {extrasLines.map((l) => (
              <li key={l.x.id} className="flex justify-between gap-3">
                <span className="text-ink-500">
                  {l.x.name}
                  {l.qty > 1 ? ` × ${l.qty}` : ''}
                </span>
                <span className="tabular-nums text-ink-700">{formatBRL(l.amount)}</span>
              </li>
            ))}
            {quote.totals.fee_pct > 0 && (
              <li className="flex justify-between gap-3">
                <span className="text-ink-500">
                  {quote.totals.fee_label} ({Number(quote.totals.fee_pct)}%)
                </span>
                <span className="tabular-nums text-ink-700">{formatBRL(roomsFee + extrasFee)}</span>
              </li>
            )}
          </ul>
          <div className="mt-4 flex items-end justify-between gap-3 border-t border-bone-200 pt-4">
            <span className="text-sm text-ink-500">{tt('book.summary.total', 'Total com taxas')}</span>
            <span className="font-display text-[28px] leading-none tabular-nums text-ink-700">{formatBRL(total)}</span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-3 text-sm">
            <span className="text-ink-500">{tt('book.summary.dueNow', 'Pagar agora')}</span>
            <span className="font-medium tabular-nums text-ink-700">{formatBRL(dueNow)}</span>
          </div>
          {captcha.enabled && <TurnstileWidget ref={captcha.ref} action="checkout" onToken={captcha.setToken} className="mt-4" />}
          {error && (
            <p className="mt-4 rounded-[14px] bg-status-alert-soft px-3 py-2 text-[13px] text-status-alert-text" role="alert">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="cc-btn-primary mt-5 h-12 w-full !text-[15px]">
            {busy ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> : <Lock size={16} strokeWidth={1.5} />}
            {tt('book.checkout.submit', 'Confirmar e pagar {v}').replace('{v}', formatBRL(dueNow))}
          </button>
          <p className="mono-label mt-3 text-center">
            {config.hotel.legal_name ?? config.property.name}
            {config.hotel.cnpj ? ` · CNPJ ${config.hotel.cnpj}` : ''}
          </p>
        </div>
      </aside>
    </form>
  )
}
