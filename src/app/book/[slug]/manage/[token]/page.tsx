'use client'

/**
 * /book/[slug]/manage/[token] — confirmação e "gerenciar minha reserva".
 *
 * Mesmo endereço para tudo: logo após o checkout (?nova=1) mostra o
 * pagamento pendente (Pix/cartão) e acompanha até a confirmação; depois
 * vira a página da reserva — quartos, valores, política, alterar contato /
 * chegada / pedidos e cancelar dentro da política (com prévia da multa e
 * do estorno). Token secreto de 64 hex; nada de login.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import {
  AlertCircle, BadgeCheck, CalendarX, Check, Clock, Hourglass, Loader2, Pencil, ShieldCheck, ShieldOff, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { Reveal } from '@/components/fx/Motion'
import { formatBRL, formatDateTime, formatLongDate, firstName, mealPlanLabel } from '@/lib/booking/format'
import type { BookingCharge, BookingView } from '@/lib/booking/types'
import { BookingFooter, BookingNotice, BookingTopbar, accentVars } from '@/components/booking/BookingChrome'
import { PaymentBox } from '@/components/booking/PaymentBox'
import { errorText, postJson, rememberBooking } from '@/components/booking/engine-client'

export default function ManageBookingPage() {
  const { slug, token } = useParams<{ slug: string; token: string }>()
  const { tt, language } = useTheme()
  const [booking, setBooking] = useState<BookingView | null>(null)
  const [missing, setMissing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [paying, setPaying] = useState(false)
  const [isNew, setIsNew] = useState(false)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ name: '', email: '', phone: '', arrival_time: '', special_requests: '' })
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const statusRef = useRef<string | null>(null)

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setRefreshing(true)
      try {
        const res = await fetch(`/api/book/${encodeURIComponent(slug)}/booking?token=${encodeURIComponent(token)}`, { cache: 'no-store' })
        const json = (await res.json().catch(() => null)) as { ok: boolean; booking?: BookingView } | null
        if (json?.ok && json.booking) {
          setBooking(json.booking)
          rememberBooking(json.booking.hotel.slug, token, json.booking.code)
        } else if (res.status === 404) {
          setMissing(true)
        }
      } finally {
        if (!quiet) setRefreshing(false)
      }
    },
    [slug, token],
  )

  useEffect(() => {
    setIsNew(new URLSearchParams(window.location.search).get('nova') === '1')
    void load(true)
  }, [load])

  // Acompanha o pagamento até confirmar (5s; para quando sai de pendente).
  useEffect(() => {
    if (booking?.status !== 'pending_payment') return
    const t = setInterval(() => void load(true), 5000)
    return () => clearInterval(t)
  }, [booking?.status, load])

  useEffect(() => {
    if (!booking) return
    if (statusRef.current === 'pending_payment' && booking.status === 'confirmed') {
      setNotice({ tone: 'ok', text: tt('book.manage.justConfirmed', 'Pagamento recebido. Reserva confirmada.') })
    }
    statusRef.current = booking.status
  }, [booking, tt])

  if (missing) {
    return (
      <BookingNotice
        icon={<AlertCircle size={22} strokeWidth={1.5} />}
        kicker={tt('book.manage.kicker', 'Minha reserva')}
        title={tt('book.manage.missing', 'Link de reserva inválido.')}
        description={tt('book.manage.missingDesc', 'Peça um novo link com o código da reserva e o e-mail.')}
        action={
          <a href={`/book/${slug}/manage`} className="cc-btn-secondary">
            {tt('book.manage.lookup', 'Recuperar link')}
          </a>
        }
      />
    )
  }
  if (!booking) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status">
        <Loader2 size={24} strokeWidth={1.5} className="animate-spin text-ink-300" />
      </div>
    )
  }

  const b = booking
  const q = b.quote
  const pendingCharge: BookingCharge | null =
    [...b.charges].reverse().find((c) => c.status === 'pending' || c.status === 'authorized') ?? null

  const pay = async (method: 'pix' | 'card') => {
    setPaying(true)
    const res = await postJson<{ charge?: unknown }>(`/api/book/${encodeURIComponent(slug)}/booking`, { token, action: 'pay', method })
    setPaying(false)
    if (!res.ok) setNotice({ tone: 'err', text: res.message ?? errorText(res.error, tt) })
    await load(true)
  }

  const startEdit = () => {
    setForm({
      name: b.guest.name,
      email: b.guest.email,
      phone: b.guest.phone ?? '',
      arrival_time: b.guest.arrival_time ?? '',
      special_requests: b.guest.special_requests ?? '',
    })
    setEditing(true)
    setNotice(null)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    const res = await postJson<{ booking?: BookingView }>(`/api/book/${encodeURIComponent(slug)}/booking`, {
      token,
      action: 'update',
      patch: form,
    })
    setSaving(false)
    if (res.ok && res.booking) {
      setBooking(res.booking)
      setEditing(false)
      setNotice({ tone: 'ok', text: tt('book.manage.saved', 'Dados atualizados. O hotel já recebeu as mudanças.') })
    } else {
      setNotice({ tone: 'err', text: errorText(res.error, tt) })
    }
  }

  const cancel = async () => {
    setCancelling(true)
    const res = await postJson<{ booking?: BookingView; refund_total?: number; refund_pending?: boolean }>(
      `/api/book/${encodeURIComponent(slug)}/booking`,
      { token, action: 'cancel', reason: cancelReason || null },
    )
    setCancelling(false)
    setConfirmCancel(false)
    if (res.ok) {
      if (res.booking) setBooking(res.booking)
      setNotice({
        tone: 'ok',
        text:
          (res.refund_total ?? 0) > 0
            ? tt('book.manage.cancelledRefund', 'Reserva cancelada. Estorno de {v} solicitado ao meio de pagamento.').replace(
                '{v}',
                formatBRL(res.refund_total ?? 0),
              )
            : tt('book.manage.cancelled', 'Reserva cancelada.'),
      })
      void load(true)
    } else {
      setNotice({ tone: 'err', text: errorText(res.error, tt) })
    }
  }

  const statusChip = {
    pending_payment: { icon: <Hourglass size={14} strokeWidth={1.5} />, label: tt('book.status.pending', 'Aguardando pagamento'), cls: 'bg-status-attention-soft text-status-attention-text' },
    confirmed: { icon: <BadgeCheck size={14} strokeWidth={1.5} />, label: tt('book.status.confirmed', 'Confirmada'), cls: 'bg-status-ready-soft text-status-ready-text' },
    cancelled: { icon: <CalendarX size={14} strokeWidth={1.5} />, label: tt('book.status.cancelled', 'Cancelada'), cls: 'bg-bone-100 text-ink-500 dark:bg-bone-100/10' },
    expired: { icon: <Clock size={14} strokeWidth={1.5} />, label: tt('book.status.expired', 'Prazo de pagamento encerrado'), cls: 'bg-bone-100 text-ink-500 dark:bg-bone-100/10' },
  }[b.status]

  const title =
    b.status === 'confirmed'
      ? isNew
        ? tt('book.manage.titleConfirmedNew', 'Tudo certo, {n}.').replace('{n}', firstName(b.guest.name))
        : tt('book.manage.titleConfirmed', 'Sua estadia está confirmada.')
      : b.status === 'pending_payment'
        ? tt('book.manage.titlePending', 'Reserva recebida, {n}.').replace('{n}', firstName(b.guest.name))
        : b.status === 'expired'
          ? tt('book.manage.titleExpired', 'Os quartos foram liberados.')
          : tt('book.manage.titleCancelled', 'Reserva cancelada.')

  const cp = b.cancel

  return (
    <div className="relative min-h-screen" style={accentVars(b.hotel.accent_color)}>
      <BookingTopbar slug={b.hotel.slug} name={b.hotel.name} logoUrl={b.hotel.logo_url} />

      <main className="mx-auto max-w-4xl space-y-6 px-4 pt-8 sm:px-6 lg:pt-12">
        <Reveal>
          <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium', statusChip.cls)}>
            {statusChip.icon}
            {statusChip.label}
          </span>
          <h1 className="mt-4 font-display text-[36px] leading-[1.04] tracking-[-0.025em] text-ink-700 sm:text-[48px]">{title}</h1>
          <p className="mt-3 font-mono text-[13px] tracking-[0.04em] text-ink-500">
            {tt('book.manage.code', 'Código')} {b.code}
            {b.rooms.length > 1 ? ` · ${tt('book.manage.roomCodes', 'quartos')} ${b.rooms.map((r) => r.code).join(', ')}` : ''}
          </p>
        </Reveal>

        {notice && (
          <p
            role="status"
            className={cn(
              'flex items-start gap-2 rounded-[16px] px-4 py-3 text-sm',
              notice.tone === 'ok' ? 'bg-status-ready-soft text-status-ready-text' : 'bg-status-alert-soft text-status-alert-text',
            )}
          >
            {notice.tone === 'ok' ? <Check size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" /> : <AlertCircle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />}
            {notice.text}
          </p>
        )}

        {b.status === 'pending_payment' && (
          <PaymentBox booking={b} charge={pendingCharge} onPay={pay} paying={paying} onRefresh={() => void load()} refreshing={refreshing} />
        )}

        {b.status === 'expired' && (
          <div className="card-luxury flex flex-wrap items-center justify-between gap-4 p-5">
            <p className="text-sm text-ink-500">{tt('book.manage.expiredDesc', 'O pagamento não foi concluído no prazo. Faça uma nova busca para reservar.')}</p>
            <a href={`/book/${b.hotel.slug}?checkin=${b.check_in}&checkout=${b.check_out}&adults=${b.adults}&children=${b.children}`} className="cc-btn-primary">
              {tt('book.manage.searchAgain', 'Buscar de novo')}
            </a>
          </div>
        )}

        {/* Estadia */}
        <section className="card-luxury p-5 sm:p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mono-label">{tt('book.manage.checkIn', 'Chegada')}</p>
              <p className="mt-1 font-display text-[22px] capitalize text-ink-700">{formatLongDate(b.check_in, language)}</p>
              <p className="text-[12px] text-ink-400">{tt('book.manage.from', 'a partir das {t}').replace('{t}', b.hotel.check_in_time)}</p>
            </div>
            <div>
              <p className="mono-label">{tt('book.manage.checkOut', 'Saída')}</p>
              <p className="mt-1 font-display text-[22px] capitalize text-ink-700">{formatLongDate(b.check_out, language)}</p>
              <p className="text-[12px] text-ink-400">{tt('book.manage.until', 'até as {t}').replace('{t}', b.hotel.check_out_time)}</p>
            </div>
          </div>
          <ul className="mt-5 space-y-3 border-t border-bone-200 pt-5">
            {q.rooms.map((r, i) => (
              <li key={r.index} className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-ink-700">
                    {r.room_type_name}
                    <span className="ml-2 font-mono text-[11px] text-ink-400">{b.rooms[i]?.code}</span>
                  </p>
                  <p className="text-[13px] text-ink-400">
                    {r.package_name ?? r.rate_plan_name} · {mealPlanLabel(r.meal_plan, tt)} · {r.adults}{' '}
                    {r.adults === 1 ? tt('book.adult', 'adulto') : tt('book.adults', 'adultos')}
                    {r.children ? ` · ${r.children} ${r.children === 1 ? tt('book.child', 'criança') : tt('book.childrenWord', 'crianças')}` : ''}
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1.5 text-[12px] text-ink-400">
                    {r.policy.refundable ? <ShieldCheck size={13} strokeWidth={1.5} /> : <ShieldOff size={13} strokeWidth={1.5} />}
                    {r.policy.refundable && r.policy.free_until
                      ? tt('book.offer.freeUntil', 'Cancelamento grátis até {d}').replace('{d}', formatDateTime(r.policy.free_until, language))
                      : tt('book.offer.nonRefundable', 'Não reembolsável')}
                  </p>
                </div>
                <p className="shrink-0 tabular-nums text-ink-700">{formatBRL(r.total)}</p>
              </li>
            ))}
            {q.extras.map((x) => (
              <li key={x.id} className="flex justify-between gap-3 text-sm">
                <span className="text-ink-500">{x.name}{x.qty > 1 ? ` × ${x.qty}` : ''}</span>
                <span className="tabular-nums text-ink-700">{formatBRL(x.amount)}</span>
              </li>
            ))}
            {q.totals.extras_fee > 0 && (
              <li className="flex justify-between gap-3 text-sm">
                <span className="text-ink-500">{q.totals.fee_label} · extras</span>
                <span className="tabular-nums text-ink-700">{formatBRL(q.totals.extras_fee)}</span>
              </li>
            )}
          </ul>
          <div className="mt-4 space-y-1.5 border-t border-bone-200 pt-4 text-sm">
            {q.totals.discount > 0 && (
              <div className="flex justify-between text-sage-700 dark:text-sage-300">
                <span>{tt('book.manage.discount', 'Descontos aplicados')}</span>
                <span className="tabular-nums">−{formatBRL(q.totals.discount)}</span>
              </div>
            )}
            <div className="flex items-end justify-between">
              <span className="text-ink-500">{tt('book.summary.total', 'Total com taxas')}</span>
              <span className="font-display text-[26px] leading-none tabular-nums text-ink-700">{formatBRL(q.totals.total)}</span>
            </div>
            <div className="flex justify-between text-ink-500">
              <span>{tt('book.manage.paid', 'Pago')}</span>
              <span className="tabular-nums">{formatBRL(b.payment.amount_paid - b.payment.refunded)}</span>
            </div>
            {b.payment.refunded > 0 && (
              <div className="flex justify-between text-ink-500">
                <span>{tt('book.manage.refunded', 'Estornado')}</span>
                <span className="tabular-nums">{formatBRL(b.payment.refunded)}</span>
              </div>
            )}
            {b.status === 'confirmed' && b.payment.balance > 0 && (
              <div className="flex justify-between font-medium text-ink-700">
                <span>{tt('book.manage.balance', 'Saldo no check-in')}</span>
                <span className="tabular-nums">{formatBRL(b.payment.balance)}</span>
              </div>
            )}
            {b.cancel_fee != null && b.cancel_fee > 0 && (
              <div className="flex justify-between text-ink-500">
                <span>{tt('book.manage.cancelFee', 'Multa de cancelamento retida')}</span>
                <span className="tabular-nums">{formatBRL(b.cancel_fee)}</span>
              </div>
            )}
          </div>
        </section>

        {/* Hóspede */}
        <section className="card-luxury p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="kicker mb-1">{tt('book.manage.guestKicker', 'Hóspede')}</p>
              <h2 className="font-display text-[22px] text-ink-700">{b.guest.name}</h2>
            </div>
            {b.can_edit && !editing && (
              <button type="button" onClick={startEdit} className="cc-btn-secondary !px-3 !py-1.5 !text-xs">
                <Pencil size={13} strokeWidth={1.5} />
                {tt('book.manage.edit', 'Alterar dados')}
              </button>
            )}
          </div>
          {editing ? (
            <form onSubmit={save} className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="sm:col-span-2">
                <span className="cc-label">{tt('book.checkout.name', 'Nome completo')}</span>
                <input className="cc-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              </label>
              <label>
                <span className="cc-label">{tt('book.checkout.email', 'E-mail')}</span>
                <input className="cc-input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
              </label>
              <label>
                <span className="cc-label">{tt('book.checkout.phone', 'Celular com DDD')}</span>
                <input className="cc-input" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </label>
              <label>
                <span className="cc-label">{tt('book.checkout.arrival', 'Previsão de chegada')}</span>
                <select className="cc-input" value={form.arrival_time} onChange={(e) => setForm({ ...form, arrival_time: e.target.value })}>
                  <option value="">{tt('book.checkout.arrivalUnknown', 'Ainda não sei')}</option>
                  {Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`).map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                  {form.arrival_time && !/:00$/.test(form.arrival_time) && <option value={form.arrival_time}>{form.arrival_time}</option>}
                </select>
              </label>
              <label className="sm:col-span-2">
                <span className="cc-label">{tt('book.checkout.requests', 'Pedidos especiais')}</span>
                <textarea
                  className="cc-input min-h-[84px]"
                  maxLength={1000}
                  value={form.special_requests}
                  onChange={(e) => setForm({ ...form, special_requests: e.target.value })}
                />
              </label>
              <div className="flex gap-2 sm:col-span-2">
                <button type="submit" disabled={saving} className="cc-btn-primary">
                  {saving && <Loader2 size={15} strokeWidth={1.5} className="animate-spin" />}
                  {tt('book.manage.save', 'Salvar alterações')}
                </button>
                <button type="button" onClick={() => setEditing(false)} className="cc-btn-ghost">
                  {tt('book.manage.discard', 'Descartar')}
                </button>
              </div>
            </form>
          ) : (
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <Field label={tt('book.checkout.email', 'E-mail')} value={b.guest.email} />
              <Field label={tt('book.checkout.phone', 'Celular com DDD')} value={b.guest.phone ?? '—'} />
              <Field label={tt('book.checkout.arrival', 'Previsão de chegada')} value={b.guest.arrival_time ?? tt('book.checkout.arrivalUnknown', 'Ainda não sei')} />
              <Field label={tt('book.checkout.requests', 'Pedidos especiais')} value={b.guest.special_requests ?? '—'} />
            </dl>
          )}
        </section>

        {/* Cancelamento */}
        {(b.status === 'confirmed' || b.status === 'pending_payment') && (
          <section className="card-luxury p-5 sm:p-6">
            <p className="kicker mb-1">{tt('book.manage.cancelKicker', 'Cancelamento')}</p>
            {cp.allowed ? (
              <>
                <p className="text-sm text-ink-500">
                  {cp.kind === 'unpaid'
                    ? tt('book.manage.cancelUnpaid', 'Sem pagamento ainda: cancelar libera os quartos sem custo.')
                    : cp.kind === 'withdrawal'
                      ? tt('book.manage.cancelWithdrawal', 'Dentro do prazo de arrependimento (até {d}): cancelamento sem custo e estorno integral de {v}.')
                          .replace('{d}', formatDateTime(cp.withdrawal_until, language))
                          .replace('{v}', formatBRL(cp.refund ?? 0))
                      : cp.kind === 'free'
                        ? tt('book.manage.cancelFree', 'Cancelamento sem custo agora. Estorno de {v}.').replace('{v}', formatBRL(cp.refund ?? 0))
                        : tt('book.manage.cancelFee2', 'Pela política da tarifa, cancelar agora retém {f} e estorna {v}.')
                            .replace('{f}', formatBRL(cp.fee_retained ?? 0))
                            .replace('{v}', formatBRL(cp.refund ?? 0))}
                </p>
                {confirmCancel ? (
                  <div className="mt-4 space-y-3">
                    <label className="block">
                      <span className="cc-label">{tt('book.manage.cancelReason', 'Motivo (opcional)')}</span>
                      <input className="cc-input" maxLength={300} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={cancel} disabled={cancelling} className="cc-btn-attention">
                        {cancelling ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <CalendarX size={15} strokeWidth={1.5} />}
                        {tt('book.manage.cancelConfirm', 'Confirmar cancelamento')}
                      </button>
                      <button type="button" onClick={() => setConfirmCancel(false)} className="cc-btn-ghost">
                        <X size={14} strokeWidth={1.5} />
                        {tt('book.manage.keep', 'Manter reserva')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirmCancel(true)} className="cc-btn-secondary mt-4">
                    {tt('book.manage.cancel', 'Cancelar reserva')}
                  </button>
                )}
              </>
            ) : (
              <p className="text-sm text-ink-500">
                {cp.reason === 'after_check_in' || cp.reason === 'in_house'
                  ? tt('book.manage.cancelHotel', 'A estadia já começou. Para mudanças, fale com o hotel.')
                  : tt('book.manage.cancelNo', 'Esta reserva não pode mais ser cancelada pelo site. Fale com o hotel.')}
                {b.hotel.contact_phone ? ` · ${b.hotel.contact_phone}` : ''}
              </p>
            )}
          </section>
        )}

        <p className="text-center text-[12px] text-ink-400">
          {tt('book.manage.keepLink', 'Guarde este link: ele dá acesso à sua reserva. Também enviamos por e-mail.')}
        </p>
      </main>

      <BookingFooter
        legal={{
          name: b.hotel.name,
          legalName: b.hotel.legal_name,
          cnpj: b.hotel.cnpj,
          address: b.hotel.address ?? b.hotel.location,
          phone: b.hotel.contact_phone,
          email: b.hotel.contact_email,
        }}
      />
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="mono-label">{label}</dt>
      <dd className="mt-0.5 break-words text-ink-700">{value}</dd>
    </div>
  )
}
