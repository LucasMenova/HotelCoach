'use client'

/**
 * Seções do portal do hóspede (/stay/[token]). Cada ação chama a rota
 * pública /api/public/stay/[token]/… e recarrega o portal em silêncio.
 */

import { useMemo, useState } from 'react'
import {
  AlertCircle, ArrowRight, Check, CheckCircle2, ChevronRight, Clock, Copy, CreditCard, DoorOpen,
  ExternalLink, Loader2, MapPin, Minus, Phone, Plus, QrCode, Receipt, RefreshCw, Sparkles, Star,
  UtensilsCrossed, Wifi, Mail, ConciergeBell, CalendarDays, Hourglass,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Modal } from '@/components/shared/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { Reveal, CountUp } from '@/components/fx/Motion'
import { StayIcon } from '@/components/stay/icons'
import { useTheme } from '@/contexts/ThemeContext'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import {
  ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL, REQUEST_CATALOG, REQUEST_STATUS_LABEL, UNIT_LABEL, brl,
  unitMultiplierLabel,
  type PayMethod, type RequestCategory, type RequestStatus, type StayChargeOutcome, type StayOffer,
  type StayPortal, type UpsellOrderStatus,
} from '@/lib/stay/types'

export type StaySectionKey = 'stay' | 'folio' | 'dining' | 'services' | 'offers' | 'checkout'
type TT = (key: string, fallback: string) => string

// ─── Utilitários ─────────────────────────────────────────────────────

export async function stayApi<T>(url: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T & { ok?: boolean; error?: string } }> {
  try {
    const res = await fetch(
      url,
      body === undefined
        ? { cache: 'no-store' }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    )
    const data = await res.json().catch(() => ({ ok: false, error: 'unavailable' }))
    return { ok: res.ok, status: res.status, data }
  } catch {
    return { ok: false, status: 0, data: { ok: false, error: 'network' } as T & { ok?: boolean; error?: string } }
  }
}

export function formatDayMonth(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`)
  return d.toLocaleDateString(getBcpLocaleNow(), { day: '2-digit', month: 'short' }).replace('.', '')
}

function formatDayLong(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`)
  return d.toLocaleDateString(getBcpLocaleNow(), { weekday: 'long', day: '2-digit', month: 'long' })
}

function formatTime(ts: string): string {
  return new Date(ts).toLocaleTimeString(getBcpLocaleNow(), { hour: '2-digit', minute: '2-digit' })
}

function formatDateTime(ts: string): string {
  return new Date(ts).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).replace('.', '')
}

function localDateKey(ts: string): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function toLocalInput(date: string, time: string): string {
  return `${date.slice(0, 10)}T${time}`
}

function errorMessage(code: string | undefined, tt: TT, extra?: { opens_at?: string; opens_on?: string }): string {
  switch (code) {
    case 'outlet_closed':
      return `${tt('stay.err.outletClosed', 'Fechado agora. Abre às')} ${extra?.opens_at ?? ''}.`
    case 'offer_unavailable':
      return tt('stay.err.offerUnavailable', 'Esta oferta não está disponível para a sua estadia.')
    case 'balance_due':
      return tt('stay.err.balanceDue', 'Há saldo em aberto. Pague ou escolha acertar na recepção.')
    case 'too_early':
      return `${tt('stay.err.tooEarly', 'Disponível a partir de')} ${extra?.opens_on ? formatDayMonth(extra.opens_on) : ''}.`
    case 'item_unavailable':
      return tt('stay.err.itemUnavailable', 'Um item acabou de sair do cardápio. Revise o pedido.')
    case 'requires_checkin':
      return tt('stay.err.requiresCheckin', 'Disponível depois do check-in.')
    case 'room_not_assigned':
      return tt('stay.err.roomNotAssigned', 'Seu quarto ainda está sendo preparado.')
    case 'note_required':
      return tt('stay.err.noteRequired', 'Conte em poucas palavras o que você precisa.')
    case 'invalid_schedule':
      return tt('stay.err.invalidSchedule', 'Escolha um horário a partir de agora.')
    case 'too_many_requests':
    case 'rate_limited':
      return tt('stay.err.rateLimited', 'Muitas tentativas seguidas. Aguarde um minuto.')
    case 'expired':
      return tt('stay.err.expired', 'Este link expirou. Peça um novo à recepção.')
    default:
      return tt('stay.err.action', 'Não foi possível concluir. Tente de novo em um momento.')
  }
}

function SectionTitle({ kicker, title, sub }: { kicker: string; title: string; sub?: string }) {
  return (
    <div className="px-1">
      <p className="kicker mb-1.5">{kicker}</p>
      <h2 className="font-display text-[26px] leading-tight tracking-[-0.02em] text-ink-700">{title}</h2>
      {sub ? <p className="mt-1 text-sm text-ink-400">{sub}</p> : null}
    </div>
  )
}

function Stepper({ value, min = 0, max, onChange, label }: { value: number; min?: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="flex items-center gap-1 rounded-full border border-bone-200 bg-bone-100 p-1" role="group" aria-label={label}>
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={value <= min}
        className="flex h-8 w-8 items-center justify-center rounded-full text-ink-500 transition hover:bg-white/60 disabled:opacity-40"
        aria-label={`${label} −`}
      >
        <Minus size={14} strokeWidth={1.5} />
      </button>
      <span className="w-6 text-center font-mono text-sm tabular-nums text-ink-700" aria-live="polite">{value}</span>
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={value >= max}
        className="flex h-8 w-8 items-center justify-center rounded-full text-ink-500 transition hover:bg-white/60 disabled:opacity-40"
        aria-label={`${label} +`}
      >
        <Plus size={14} strokeWidth={1.5} />
      </button>
    </div>
  )
}

const STATUS_TONE: Record<string, string> = {
  open: 'cc-badge-meta',
  requested: 'cc-badge-meta',
  in_progress: 'cc-badge-passive',
  confirmed: 'cc-badge-passive',
  sent_to_kitchen: 'cc-badge-passive',
  partially_served: 'cc-badge-passive',
  done: 'cc-badge-passive',
  fulfilled: 'cc-badge-passive',
  served: 'cc-badge-passive',
  closed: 'cc-badge-passive',
  declined: 'cc-badge-meta',
  cancelled: 'cc-badge-meta',
}

function StatusChip({ status, label }: { status: string; label: string }) {
  const done = ['done', 'fulfilled', 'served', 'closed'].includes(status)
  return (
    <span className={cn(STATUS_TONE[status] ?? 'cc-badge-meta', 'shrink-0')}>
      {done ? <Check size={11} strokeWidth={1.5} /> : null}
      {label}
    </span>
  )
}

function rsStatusLabel(status: string, tt: TT): string {
  if (status === 'open' || status === 'sent_to_kitchen') return tt('stay.rs.preparing', 'Na cozinha')
  if (status === 'partially_served' || status === 'served') return tt('stay.rs.delivered', 'Entregue')
  if (status === 'closed') return tt('stay.rs.closed', 'Concluído')
  if (status === 'cancelled') return tt('stay.rs.cancelled', 'Cancelado')
  return status
}

/** Resultado de uma cobrança (Pix pendente, link de cartão, demonstração, falha). */
function PaymentOutcomeView({ outcome, onRefresh }: { outcome: StayChargeOutcome; onRefresh: () => void }) {
  const { tt } = useTheme()
  const [copied, setCopied] = useState(false)

  if (outcome.status === 'pending' && outcome.pix) {
    const code = outcome.pix.copyPaste
    return (
      <div className="space-y-3 rounded-[18px] border border-bone-200 bg-bone-100 p-4">
        <p className="flex items-center gap-2 text-sm font-medium text-ink-700">
          <QrCode size={16} strokeWidth={1.5} className="text-sage-500" />
          {tt('stay.pay.pixTitle', 'Pague com Pix')}
        </p>
        {outcome.pix.qrCodeBase64 ? (
          <img
            src={`data:image/png;base64,${outcome.pix.qrCodeBase64}`}
            alt={tt('stay.pay.qrAlt', 'QR code Pix')}
            className="mx-auto h-44 w-44 rounded-[14px] bg-white p-2"
          />
        ) : null}
        <p className="break-all rounded-[12px] bg-white/60 px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-500">{code}</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="cc-btn-secondary !py-2 !text-xs"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code)
                setCopied(true)
                setTimeout(() => setCopied(false), 1800)
              } catch {
                toast.error(tt('stay.copyFail', 'Não foi possível copiar.'))
              }
            }}
          >
            {copied ? <Check size={13} strokeWidth={1.5} /> : <Copy size={13} strokeWidth={1.5} />}
            {copied ? tt('stay.copied', 'Copiado') : tt('stay.pay.copyCode', 'Copiar código')}
          </button>
          <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={onRefresh}>
            <RefreshCw size={13} strokeWidth={1.5} />
            {tt('stay.pay.paidRefresh', 'Já paguei · atualizar')}
          </button>
        </div>
        {outcome.pix.expiresAt ? (
          <p className="mono-label">{tt('stay.pay.expires', 'válido até')} · {formatDateTime(outcome.pix.expiresAt)}</p>
        ) : null}
      </div>
    )
  }

  if (outcome.status === 'pending' && outcome.checkoutUrl) {
    return (
      <div className="space-y-3 rounded-[18px] border border-bone-200 bg-bone-100 p-4">
        <p className="flex items-center gap-2 text-sm font-medium text-ink-700">
          <CreditCard size={16} strokeWidth={1.5} className="text-sage-500" />
          {tt('stay.pay.cardTitle', 'Pagamento com cartão')}
        </p>
        <p className="text-xs text-ink-400">{tt('stay.pay.cardBody', 'Você conclui no ambiente seguro do gateway e volta para cá.')}</p>
        <a href={outcome.checkoutUrl} className="cc-btn-secondary !py-2 !text-xs">
          {tt('stay.pay.cardCta', 'Pagar com cartão')}
          <ExternalLink size={13} strokeWidth={1.5} />
        </a>
      </div>
    )
  }

  if (outcome.status === 'failed') {
    return (
      <p className="flex items-start gap-2 rounded-[14px] border border-status-alert-border bg-status-alert-soft px-4 py-3 text-sm text-status-alert-text">
        <AlertCircle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
        <span>{tt('stay.pay.failed', 'Não foi possível cobrar agora. O valor ficou na conta do quarto.')}</span>
      </p>
    )
  }

  const demo = outcome.mode === 'demo' || outcome.mode === 'simulated'
  return (
    <div className="flex items-start gap-3 rounded-[18px] border border-sage-500/20 bg-sage-500/[0.07] px-4 py-3">
      <CheckCircle2 size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-sage-600" />
      <div>
        <p className="text-sm font-medium text-ink-700">
          {demo ? tt('stay.pay.demoOk', 'Pagamento aprovado · modo demonstração') : tt('stay.pay.ok', 'Pagamento aprovado.')}
        </p>
        {outcome.mode === 'demo' ? (
          <p className="mono-label mt-1">{tt('stay.pay.demoHint', 'sem gateway conectado · conecte em Integrações')}</p>
        ) : null}
      </div>
    </div>
  )
}

// ─── Estadia ─────────────────────────────────────────────────────────

export function StaySection({ data, onGo }: { data: StayPortal; onGo: (k: StaySectionKey) => void }) {
  const { tt } = useTheme()
  const h = data.hotel
  const [copied, setCopied] = useState(false)

  const activity = useMemo(() => {
    const rows: { id: string; when: string; label: string; status: string; statusLabel: string; icon: string; go: StaySectionKey }[] = []
    data.orders.forEach((o) =>
      rows.push({
        id: o.id, when: o.created_at, label: o.title, status: o.status,
        statusLabel: tt(`stay.order.${o.status}`, ORDER_STATUS_LABEL[o.status]), icon: o.icon ?? 'Sparkles', go: 'offers',
      }),
    )
    data.requests.forEach((r) =>
      rows.push({
        id: r.id, when: r.created_at, label: r.label, status: r.status,
        statusLabel: tt(`stay.request.${r.status}`, REQUEST_STATUS_LABEL[r.status]),
        icon: REQUEST_CATALOG.find((c) => c.code === r.item_code && c.category === r.category)?.icon ?? 'ConciergeBell',
        go: 'services',
      }),
    )
    data.room_service.orders.forEach((o) =>
      rows.push({
        id: o.id, when: o.opened_at, label: `${tt('stay.rs.order', 'Pedido')} ${o.number} · ${o.outlet ?? ''}`, status: o.status,
        statusLabel: rsStatusLabel(o.status, tt), icon: 'UtensilsCrossed', go: 'dining',
      }),
    )
    return rows.sort((a, b) => b.when.localeCompare(a.when)).slice(0, 6)
  }, [data, tt])

  const mapsUrl = h.address || h.location
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${h.name} ${h.address ?? h.location ?? ''}`)}`
    : null

  return (
    <div className="space-y-4">
      {data.phase === 'post_stay' ? (
        <Reveal>
          <div className="cc-card-quiet rounded-[24px] p-6">
            <p className="mob-kicker mb-2">{tt('stay.post.kicker', 'Até a próxima')}</p>
            <h2 className="font-display text-[26px] leading-tight text-bone-100">
              {tt('stay.post.title', 'Obrigado pela estadia')}{data.guest.first_name ? `, ${data.guest.first_name}` : ''}.
            </h2>
            <p className="mt-2 text-sm text-mob-marfim-muted">
              {data.checkout.state?.status === 'completed'
                ? tt('stay.post.expressDone', 'Seu check-out expresso foi concluído. A conta final fica disponível aqui.')
                : tt('stay.post.body', 'Sua conta final fica disponível aqui por alguns dias.')}
            </p>
            <button type="button" className="mob-btn-secondary mt-4 inline-flex items-center gap-2 text-sm" onClick={() => onGo('folio')}>
              {tt('stay.post.seeFolio', 'Ver conta final')}
              <ArrowRight size={14} strokeWidth={1.5} />
            </button>
          </div>
        </Reveal>
      ) : null}

      {data.phase === 'pre_arrival' ? (
        <Reveal>
          <div className="card-luxury p-5">
            <p className="kicker mb-1.5">{tt('stay.pre.kicker', 'Antes de chegar')}</p>
            <h3 className="font-display text-[20px] leading-tight text-ink-700">{tt('stay.pre.title', 'Deixe tudo pronto para a chegada.')}</h3>
            <p className="mt-1.5 text-sm text-ink-400">
              {tt('stay.pre.body', 'Check-in a partir das')} {h.check_in_time}
              {data.reservation.arrival_time_estimate ? ` · ${tt('stay.pre.eta', 'previsão de chegada')} ${data.reservation.arrival_time_estimate}` : ''}.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {data.offers.length > 0 ? (
                <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={() => onGo('offers')}>
                  <Sparkles size={13} strokeWidth={1.5} />
                  {tt('stay.pre.offers', 'Transfer, entrada antecipada e mais')}
                </button>
              ) : null}
              <button type="button" className="cc-btn-ghost !py-2 !text-xs" onClick={() => onGo('services')}>
                <ConciergeBell size={13} strokeWidth={1.5} />
                {tt('stay.pre.requests', 'Pedidos especiais')}
              </button>
            </div>
          </div>
        </Reveal>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Reveal delay={0.04}>
          <div className="card-luxury h-full p-5">
            <p className="flex items-center gap-2 text-ink-400">
              <Wifi size={15} strokeWidth={1.5} />
              <span className="mono-label">{tt('stay.wifi', 'Wi-fi')}</span>
            </p>
            {h.wifi_name ? (
              <>
                <p className="mt-3 font-display text-[19px] leading-tight text-ink-700 break-all">{h.wifi_name}</p>
                {h.wifi_password ? (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-[12px] bg-bone-100 px-3 py-2">
                    <span className="truncate font-mono text-sm text-ink-600">{h.wifi_password}</span>
                    <button
                      type="button"
                      className="flex shrink-0 items-center gap-1 text-xs text-ink-400 transition hover:text-ink-700"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(h.wifi_password ?? '')
                          setCopied(true)
                          setTimeout(() => setCopied(false), 1800)
                        } catch {
                          toast.error(tt('stay.copyFail', 'Não foi possível copiar.'))
                        }
                      }}
                    >
                      {copied ? <Check size={13} strokeWidth={1.5} /> : <Copy size={13} strokeWidth={1.5} />}
                      {copied ? tt('stay.copied', 'Copiado') : tt('stay.copy', 'Copiar')}
                    </button>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="mt-3 text-sm text-ink-400">{tt('stay.wifiDesk', 'A senha é entregue no check-in.')}</p>
            )}
          </div>
        </Reveal>

        <Reveal delay={0.08}>
          <div className="card-luxury h-full p-5">
            <p className="flex items-center gap-2 text-ink-400">
              <Clock size={15} strokeWidth={1.5} />
              <span className="mono-label">{tt('stay.hours', 'Horários')}</span>
            </p>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-ink-400">{tt('stay.checkIn', 'Entrada')}</dt>
                <dd className="font-mono text-ink-700">{h.check_in_time}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-400">{tt('stay.checkOut', 'Saída')}</dt>
                <dd className="font-mono text-ink-700">{h.check_out_time}</dd>
              </div>
              {h.breakfast_start && h.breakfast_end ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-400">
                    {tt('stay.breakfast', 'Café da manhã')}
                    {h.breakfast_included ? <span className="ml-1 text-[11px] text-sage-600">· {tt('stay.included', 'incluso')}</span> : null}
                  </dt>
                  <dd className="font-mono text-ink-700">{h.breakfast_start}–{h.breakfast_end}</dd>
                </div>
              ) : null}
            </dl>
          </div>
        </Reveal>
      </div>

      <Reveal delay={0.12}>
        <div className="card-luxury p-5">
          <p className="mono-label mb-3">{h.name}</p>
          <div className="space-y-2.5 text-sm">
            {h.address || h.location ? (
              <a
                href={mapsUrl ?? '#'}
                target="_blank"
                rel="noreferrer"
                className="flex items-start gap-2.5 text-ink-600 transition hover:text-ink-700"
              >
                <MapPin size={15} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-400" />
                <span>{h.address ?? h.location}</span>
              </a>
            ) : null}
            {h.phone ? (
              <a href={`tel:${h.phone.replace(/[^\d+]/g, '')}`} className="flex items-center gap-2.5 text-ink-600 transition hover:text-ink-700">
                <Phone size={15} strokeWidth={1.5} className="shrink-0 text-ink-400" />
                <span className="font-mono">{h.phone}</span>
              </a>
            ) : null}
            {h.email ? (
              <a href={`mailto:${h.email}`} className="flex items-center gap-2.5 text-ink-600 transition hover:text-ink-700">
                <Mail size={15} strokeWidth={1.5} className="shrink-0 text-ink-400" />
                <span>{h.email}</span>
              </a>
            ) : null}
          </div>
          {h.house_rules ? (
            <p className="mt-4 border-t border-bone-200 pt-3 text-xs leading-relaxed text-ink-400">{h.house_rules}</p>
          ) : null}
          <p className="mono-label mt-4">{tt('stay.code', 'reserva')} · {data.reservation.code}</p>
        </div>
      </Reveal>

      {activity.length > 0 ? (
        <Reveal delay={0.16}>
          <div className="card-luxury p-5">
            <p className="mono-label mb-3">{tt('stay.activity', 'Seus pedidos')}</p>
            <ul className="divide-y divide-bone-200">
              {activity.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => onGo(a.go)} className="flex w-full items-center gap-3 py-2.5 text-left">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-bone-100 text-ink-500">
                      <StayIcon name={a.icon} size={15} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-ink-700">{a.label}</span>
                      <span className="block font-mono text-[10.5px] text-ink-400">{formatDateTime(a.when)}</span>
                    </span>
                    <StatusChip status={a.status} label={a.statusLabel} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Reveal>
      ) : null}
    </div>
  )
}

// ─── Conta (folio) ───────────────────────────────────────────────────

export function FolioSection({ data, onGo }: { data: StayPortal; onGo: (k: StaySectionKey) => void }) {
  const { tt } = useTheme()
  const folio = data.folio
  const groups = useMemo(() => {
    const m = new Map<string, NonNullable<StayPortal['folio']>['items']>()
    folio?.items.forEach((it) => {
      const k = localDateKey(it.posted_at)
      m.set(k, [...(m.get(k) ?? []), it])
    })
    return Array.from(m.entries())
  }, [folio])

  return (
    <div className="space-y-4">
      <SectionTitle
        kicker={tt('stay.folio.kicker', 'Conta da estadia')}
        title={tt('stay.folio.title', 'Sua conta')}
        sub={tt('stay.folio.sub', 'Pedidos ao quarto e ofertas aparecem aqui na hora.')}
      />

      <Reveal>
        <div className="glass-strong liquid-edge rounded-[24px] p-5">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <p className="mono-label">{tt('stay.folio.charges', 'Lançamentos')}</p>
              <p className="mt-1 font-mono text-sm tabular-nums text-ink-700">{brl(folio?.total_charges ?? 0)}</p>
            </div>
            <div>
              <p className="mono-label">{tt('stay.folio.payments', 'Pagos')}</p>
              <p className="mt-1 font-mono text-sm tabular-nums text-sage-600">{brl(folio?.total_payments ?? 0)}</p>
            </div>
            <div className="text-right">
              <p className="mono-label">{tt('stay.folio.balance', 'Saldo')}</p>
              <p className="mt-0.5 font-display text-[26px] leading-none tabular-nums text-ink-700">
                <CountUp value={folio?.balance ?? 0} format={(n) => brl(n)} />
              </p>
            </div>
          </div>
          {data.phase === 'in_stay' ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-bone-200 pt-4">
              <p className="text-xs text-ink-400">
                {data.checkout.available
                  ? tt('stay.folio.checkoutReady', 'O check-out expresso já está disponível.')
                  : `${tt('stay.folio.settleAt', 'O saldo é acertado no check-out')} · ${formatDayMonth(data.reservation.check_out_date)}`}
              </p>
              {data.checkout.available ? (
                <button type="button" className="cc-btn-secondary !py-2 !text-xs" onClick={() => onGo('checkout')}>
                  <DoorOpen size={13} strokeWidth={1.5} />
                  {tt('stay.folio.goCheckout', 'Fazer check-out')}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </Reveal>

      {groups.length === 0 ? (
        <EmptyState
          icon={<Receipt size={22} strokeWidth={1.5} />}
          title={tt('stay.folio.empty', 'Nenhum lançamento ainda.')}
          meta={tt('stay.folio.emptyMeta', 'a conta é aberta no check-in')}
        />
      ) : (
        <Reveal delay={0.05}>
          <div className="card-luxury divide-y divide-bone-200 px-5">
            {groups.map(([day, items]) => (
              <section key={day} className="py-4">
                <p className="mono-label mb-2 capitalize">{formatDayLong(day)}</p>
                <ul className="space-y-2">
                  {items.map((it) => {
                    const isPayment = it.kind === 'payment' || it.kind === 'refund'
                    return (
                      <li key={it.id} className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 text-ink-600">
                          {it.description}
                          {Number(it.quantity) > 1 && !isPayment ? (
                            <span className="ml-1 font-mono text-[11px] text-ink-400">· {Number(it.quantity)}x</span>
                          ) : null}
                        </span>
                        <span className={cn('shrink-0 font-mono tabular-nums', isPayment ? 'text-sage-600' : 'text-ink-700')}>
                          {isPayment ? '− ' : ''}
                          {brl(Math.abs(Number(it.amount)))}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </div>
        </Reveal>
      )}
    </div>
  )
}

// ─── Pedir ao quarto (room service) ──────────────────────────────────

export function DiningSection({ data, token, onDone }: { data: StayPortal; token: string; onDone: () => void }) {
  const { tt } = useTheme()
  const rs = data.room_service
  const [outletId, setOutletId] = useState<string | null>(rs.outlets[0]?.id ?? null)
  const [cart, setCart] = useState<Record<string, number>>({})
  const [notes, setNotes] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ number: string; eta: number; total: number } | null>(null)

  const outlet = rs.outlets.find((o) => o.id === outletId) ?? rs.outlets[0]
  const itemsById = useMemo(() => {
    const m = new Map<string, { name: string; price: number }>()
    outlet?.categories.forEach((c) => c.items.forEach((i) => m.set(i.id, { name: i.name, price: Number(i.price) })))
    return m
  }, [outlet])

  const lines = Object.entries(cart).filter(([id, q]) => q > 0 && itemsById.has(id))
  const count = lines.reduce((s, [, q]) => s + q, 0)
  const subtotal = lines.reduce((s, [id, q]) => s + (itemsById.get(id)?.price ?? 0) * q, 0)
  const service = Math.round(subtotal * Number(outlet?.service_charge_pct ?? 0)) / 100
  const total = subtotal + service

  const switchOutlet = (id: string) => {
    setOutletId(id)
    setCart({})
  }

  const submit = async () => {
    if (!outlet || lines.length === 0) return
    setBusy(true)
    const res = await stayApi<{ number: string; eta_minutes: number; total: number; opens_at?: string }>(
      `/api/public/stay/${encodeURIComponent(token)}/room-service`,
      { outlet_id: outlet.id, items: lines.map(([menu_item_id, quantity]) => ({ menu_item_id, quantity })), notes },
    )
    setBusy(false)
    if (!res.ok || !res.data.ok) {
      toast.error(errorMessage(res.data.error, tt, { opens_at: res.data.opens_at }))
      return
    }
    setSent({ number: res.data.number, eta: res.data.eta_minutes, total: Number(res.data.total) })
    setCart({})
    setNotes('')
    onDone()
  }

  if (!rs.available) {
    return (
      <div className="space-y-4">
        <SectionTitle kicker={tt('stay.dining.kicker', 'Room service')} title={tt('stay.dining.title', 'Pedir ao quarto')} />
        <EmptyState
          icon={<UtensilsCrossed size={22} strokeWidth={1.5} />}
          title={
            rs.reason === 'room_not_assigned'
              ? tt('stay.err.roomNotAssigned', 'Seu quarto ainda está sendo preparado.')
              : rs.reason === 'no_menu'
                ? tt('stay.dining.noMenu', 'O cardápio do quarto não está disponível agora.')
                : tt('stay.err.requiresCheckin', 'Disponível depois do check-in.')
          }
          meta={tt('stay.dining.deskMeta', 'a recepção atende pelo telefone do quarto')}
        />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <SectionTitle
        kicker={tt('stay.dining.kicker', 'Room service')}
        title={tt('stay.dining.title', 'Pedir ao quarto')}
        sub={`${tt('stay.dining.sub', 'Entregamos no quarto')} ${data.reservation.room_number ?? ''} · ${tt('stay.dining.charged', 'lançado na sua conta')}`}
      />

      {sent ? (
        <Reveal>
          <div className="flex items-start gap-3 rounded-[20px] border border-sage-500/20 bg-sage-500/[0.07] p-4">
            <CheckCircle2 size={20} strokeWidth={1.5} className="mt-0.5 shrink-0 text-sage-600" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink-700">
                {tt('stay.dining.sent', 'Pedido')} {sent.number} {tt('stay.dining.sentKitchen', 'enviado à cozinha.')}
              </p>
              <p className="mt-0.5 text-xs text-ink-400">
                {tt('stay.dining.eta', 'Previsão de entrega')} · {sent.eta} min · {brl(sent.total)} {tt('stay.dining.onFolio', 'na conta')}
              </p>
            </div>
            <button type="button" className="text-xs text-ink-400 hover:text-ink-700" onClick={() => setSent(null)}>
              {tt('stay.close', 'Fechar')}
            </button>
          </div>
        </Reveal>
      ) : null}

      {rs.outlets.length > 1 ? (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label={tt('stay.dining.outlets', 'Cardápios')}>
          {rs.outlets.map((o) => (
            <button
              key={o.id}
              type="button"
              role="tab"
              aria-selected={o.id === outlet?.id}
              onClick={() => switchOutlet(o.id)}
              className={cn(
                'shrink-0 rounded-full px-4 py-2 text-sm transition',
                o.id === outlet?.id ? 'mh-nav-pill text-ink-700' : 'text-ink-400 hover:text-ink-700',
              )}
            >
              {o.name}
            </button>
          ))}
        </div>
      ) : null}

      {outlet ? (
        <Reveal key={outlet.id}>
          <div className="card-luxury p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-[20px] leading-tight text-ink-700">{outlet.name}</h3>
                {outlet.description ? <p className="mt-0.5 text-xs text-ink-400">{outlet.description}</p> : null}
              </div>
              <span className={outlet.open_now ? 'cc-badge-passive' : 'cc-badge-meta'}>
                <span className={cn('h-1.5 w-1.5 rounded-full', outlet.open_now ? 'status-dot-green' : 'bg-ink-200')} aria-hidden />
                {outlet.open_now
                  ? `${tt('stay.dining.openUntil', 'Aberto até')} ${outlet.closes_at ?? ''}`
                  : `${tt('stay.dining.opensAt', 'Abre às')} ${outlet.opens_at ?? ''}`}
              </span>
            </div>

            <div className="mt-4 space-y-5">
              {outlet.categories.map((c) => (
                <section key={c.id}>
                  <p className="mono-label mb-2">{c.name}</p>
                  <ul className="divide-y divide-bone-200">
                    {c.items.map((i) => {
                      const q = cart[i.id] ?? 0
                      return (
                        <li key={i.id} className="flex items-start gap-3 py-3">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm text-ink-700">
                              {i.name}
                              {i.is_signature ? (
                                <span className="ml-1.5 font-display text-[12px] italic text-clay-500">{tt('stay.dining.signature', 'assinatura')}</span>
                              ) : null}
                            </p>
                            {i.description ? <p className="mt-0.5 text-xs leading-relaxed text-ink-400">{i.description}</p> : null}
                            <p className="mt-1 font-mono text-[12px] tabular-nums text-ink-600">{brl(Number(i.price))}</p>
                          </div>
                          {q > 0 ? (
                            <Stepper value={q} max={20} label={i.name} onChange={(n) => setCart((s) => ({ ...s, [i.id]: n }))} />
                          ) : (
                            <button
                              type="button"
                              disabled={!outlet.open_now}
                              onClick={() => setCart((s) => ({ ...s, [i.id]: 1 }))}
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-bone-200 text-ink-500 transition hover:bg-white/60 disabled:opacity-40"
                              aria-label={`${tt('stay.dining.add', 'Adicionar')} ${i.name}`}
                            >
                              <Plus size={15} strokeWidth={1.5} />
                            </button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </section>
              ))}
            </div>
            {Number(outlet.service_charge_pct) > 0 ? (
              <p className="mono-label mt-4">
                {tt('stay.dining.service', 'taxa de serviço')} · {Number(outlet.service_charge_pct)}%
              </p>
            ) : null}
          </div>
        </Reveal>
      ) : null}

      {rs.orders.length > 0 ? (
        <div className="card-luxury p-5">
          <p className="mono-label mb-3">{tt('stay.dining.history', 'Pedidos ao quarto')}</p>
          <ul className="divide-y divide-bone-200">
            {rs.orders.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-ink-700">
                    {o.number} · {o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                  </p>
                  <p className="font-mono text-[10.5px] text-ink-400">{formatDateTime(o.opened_at)} · {brl(Number(o.total))}</p>
                </div>
                <StatusChip status={o.status} label={rsStatusLabel(o.status, tt)} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {count > 0 ? (
        <div className="fixed inset-x-3 bottom-[92px] z-30 mx-auto max-w-xl">
          <div className="glass-strong flex items-center justify-between gap-3 rounded-full py-2 pl-5 pr-2 shadow-glass-lg">
            <p className="min-w-0 truncate text-sm text-ink-700">
              <span className="font-mono tabular-nums">{count}</span> {count === 1 ? tt('stay.item', 'item') : tt('stay.items', 'itens')} ·{' '}
              <span className="font-mono tabular-nums">{brl(total)}</span>
            </p>
            <button type="button" className="cc-btn-primary !py-2.5 !text-sm" onClick={() => setReviewing(true)}>
              {tt('stay.dining.review', 'Revisar pedido')}
              <ChevronRight size={15} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      ) : null}

      <Modal
        open={reviewing}
        onClose={() => setReviewing(false)}
        title={tt('stay.dining.reviewTitle', 'Seu pedido')}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setReviewing(false)}>
              {tt('stay.back', 'Voltar')}
            </button>
            <button
              type="button"
              className="cc-btn-primary"
              disabled={busy || lines.length === 0}
              onClick={async () => {
                await submit()
                setReviewing(false)
              }}
            >
              {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('stay.dining.confirm', 'Lançar na conta do quarto')}
            </button>
          </div>
        }
      >
        <ul className="space-y-2 text-sm">
          {lines.map(([id, q]) => (
            <li key={id} className="flex justify-between gap-3">
              <span className="text-ink-600">
                <span className="font-mono tabular-nums">{q}×</span> {itemsById.get(id)?.name}
              </span>
              <span className="font-mono tabular-nums text-ink-700">{brl((itemsById.get(id)?.price ?? 0) * q)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 space-y-1 border-t border-bone-200 pt-3 text-sm">
          <div className="flex justify-between text-ink-400">
            <span>{tt('stay.subtotal', 'Subtotal')}</span>
            <span className="font-mono tabular-nums">{brl(subtotal)}</span>
          </div>
          {service > 0 ? (
            <div className="flex justify-between text-ink-400">
              <span>{tt('stay.dining.serviceCharge', 'Serviço')} ({Number(outlet?.service_charge_pct ?? 0)}%)</span>
              <span className="font-mono tabular-nums">{brl(service)}</span>
            </div>
          ) : null}
          <div className="flex justify-between font-medium text-ink-700">
            <span>{tt('stay.total', 'Total')}</span>
            <span className="font-mono tabular-nums">{brl(total)}</span>
          </div>
        </div>
        <label className="cc-label mt-5" htmlFor="rs-notes">{tt('stay.dining.notes', 'Observações')}</label>
        <textarea
          id="rs-notes"
          className="input min-h-[72px] text-base sm:text-sm"
          maxLength={300}
          placeholder={tt('stay.dining.notesPh', 'Ponto da carne, alergias, horário de entrega')}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Modal>
    </div>
  )
}

// ─── Serviços (solicitações) ─────────────────────────────────────────

const GROUPS: { category: RequestCategory; label: string; key: string }[] = [
  { category: 'housekeeping', label: 'Governança', key: 'stay.req.group.housekeeping' },
  { category: 'amenity', label: 'Itens para o quarto', key: 'stay.req.group.amenity' },
  { category: 'maintenance', label: 'Manutenção', key: 'stay.req.group.maintenance' },
  { category: 'other', label: 'Outro', key: 'stay.req.group.other' },
]

export function ServicesSection({ data, token, onDone }: { data: StayPortal; token: string; onDone: () => void }) {
  const { tt } = useTheme()
  const [picked, setPicked] = useState<(typeof REQUEST_CATALOG)[number] | null>(null)
  const [note, setNote] = useState('')
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const pre = data.phase === 'pre_arrival'
  const groups = pre ? GROUPS.filter((g) => g.category === 'amenity' || g.category === 'other') : GROUPS

  const open = (item: (typeof REQUEST_CATALOG)[number]) => {
    setPicked(item)
    setNote('')
    setWhen('')
  }

  const submit = async () => {
    if (!picked) return
    if (picked.code === 'other' && !note.trim()) {
      toast.error(errorMessage('note_required', tt))
      return
    }
    setBusy(true)
    const res = await stayApi<{ label: string }>(`/api/public/stay/${encodeURIComponent(token)}/requests`, {
      category: picked.category,
      item_code: picked.code,
      note,
      preferred_time: when,
    })
    setBusy(false)
    if (!res.ok || !res.data.ok) {
      toast.error(errorMessage(res.data.error, tt))
      return
    }
    toast.success(pre ? tt('stay.req.savedPre', 'Anotado. Deixamos pronto para a sua chegada.') : tt('stay.req.saved', 'Pedido enviado à equipe.'))
    setPicked(null)
    onDone()
  }

  return (
    <div className="space-y-4">
      <SectionTitle
        kicker={pre ? tt('stay.req.kickerPre', 'Pedidos especiais') : tt('stay.req.kicker', 'Serviços')}
        title={pre ? tt('stay.req.titlePre', 'Algo para a sua chegada?') : tt('stay.req.title', 'Do que você precisa?')}
        sub={pre ? tt('stay.req.subPre', 'A equipe prepara o quarto antes de você chegar.') : tt('stay.req.sub', 'O pedido chega direto à equipe responsável.')}
      />

      {groups.map((g, gi) => (
        <Reveal key={g.category} delay={gi * 0.04}>
          <section>
            <p className="mono-label mb-2 px-1">{tt(g.key, g.label)}</p>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {REQUEST_CATALOG.filter((c) => c.category === g.category).map((c) => (
                <button
                  key={`${c.category}-${c.code}`}
                  type="button"
                  onClick={() => open(c)}
                  className="glass-subtle flex items-center gap-2.5 rounded-[16px] px-3.5 py-3 text-left text-sm text-ink-700 transition-colors duration-200 hover:bg-white/40"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sage-500/10 text-sage-600">
                    <StayIcon name={c.icon} size={15} />
                  </span>
                  <span className="min-w-0 leading-tight">{tt(`stay.req.item.${c.category}.${c.code}`, c.label)}</span>
                </button>
              ))}
            </div>
          </section>
        </Reveal>
      ))}

      {data.requests.length > 0 ? (
        <div className="card-luxury p-5">
          <p className="mono-label mb-3">{tt('stay.req.mine', 'Seus pedidos')}</p>
          <ul className="divide-y divide-bone-200">
            {data.requests.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-bone-100 text-ink-500">
                  <StayIcon name={REQUEST_CATALOG.find((c) => c.code === r.item_code && c.category === r.category)?.icon} size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-ink-700">{r.label}</p>
                  <p className="truncate font-mono text-[10.5px] text-ink-400">
                    {formatDateTime(r.created_at)}
                    {r.preferred_time ? ` · ${r.preferred_time}` : ''}
                    {r.note ? ` · ${r.note}` : ''}
                  </p>
                </div>
                <StatusChip status={r.status} label={tt(`stay.request.${r.status}`, REQUEST_STATUS_LABEL[r.status as RequestStatus])} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <Modal
        open={!!picked}
        onClose={() => setPicked(null)}
        title={picked ? tt(`stay.req.item.${picked.category}.${picked.code}`, picked.label) : undefined}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="cc-btn-ghost" onClick={() => setPicked(null)}>
              {tt('stay.cancel', 'Cancelar')}
            </button>
            <button type="button" className="cc-btn-primary" disabled={busy} onClick={submit}>
              {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
              {tt('stay.req.send', 'Enviar pedido')}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="cc-label" htmlFor="req-note">
              {picked?.code === 'other' ? tt('stay.req.whatNeed', 'O que você precisa?') : tt('stay.req.details', 'Detalhes (opcional)')}
            </label>
            <textarea
              id="req-note"
              className="input min-h-[80px] text-base sm:text-sm"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                picked?.category === 'maintenance'
                  ? tt('stay.req.phMaint', 'Ex.: o ar não gela desde a noite passada')
                  : tt('stay.req.ph', 'Ex.: dois travesseiros mais firmes')
              }
            />
          </div>
          {!pre && picked && picked.category !== 'maintenance' ? (
            <div>
              <p className="cc-label">{tt('stay.req.when', 'Quando')}</p>
              <div className="flex flex-wrap gap-2">
                {[
                  { v: '', l: tt('stay.req.now', 'Agora') },
                  { v: '18:00', l: '18:00' },
                  { v: '20:00', l: '20:00' },
                  { v: '22:00', l: '22:00' },
                ].map((o) => (
                  <button
                    key={o.v || 'now'}
                    type="button"
                    onClick={() => setWhen(o.v)}
                    className={cn(
                      'rounded-full px-3.5 py-1.5 text-sm transition',
                      when === o.v ? 'mh-nav-pill text-ink-700' : 'border border-bone-200 text-ink-400 hover:text-ink-700',
                    )}
                  >
                    {o.l}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {pre ? <p className="mono-label">{tt('stay.req.preHint', 'fica registrado na sua reserva')}</p> : null}
        </div>
      </Modal>
    </div>
  )
}

// ─── Ofertas (upsell) ────────────────────────────────────────────────

type PurchaseOutcome = {
  status: string
  title: string
  total_amount: number
  requires_approval: boolean
  payment: StayChargeOutcome | null
}

export function OffersSection({ data, token, onDone }: { data: StayPortal; token: string; onDone: () => void }) {
  const { tt } = useTheme()
  const [offer, setOffer] = useState<StayOffer | null>(null)
  const [qty, setQty] = useState(1)
  const [schedule, setSchedule] = useState('')
  const [notes, setNotes] = useState('')
  const [payNow, setPayNow] = useState(false)
  const [method, setMethod] = useState<PayMethod>('pix')
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<PurchaseOutcome | null>(null)

  const pick = (o: StayOffer) => {
    setOffer(o)
    setQty(o.default_quantity || 1)
    setNotes('')
    setPayNow(false)
    setOutcome(null)
    const tomorrow = new Date(`${data.today}T12:00:00`)
    tomorrow.setDate(tomorrow.getDate() + 1)
    const tomorrowIso = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`
    if (o.category === 'transfer') {
      setSchedule(
        data.phase === 'pre_arrival'
          ? toLocalInput(data.reservation.check_in_date, '13:00')
          : toLocalInput(data.reservation.check_out_date, '09:00'),
      )
    } else if (o.category === 'spa') setSchedule(toLocalInput(tomorrowIso, '17:00'))
    else if (o.category === 'experience') setSchedule(toLocalInput(tomorrowIso, '09:00'))
    else setSchedule('')
  }

  const total = offer ? Number(offer.price) * qty * offer.multiplier : 0
  const isGuestUnit = offer?.pricing_unit === 'per_guest' || offer?.pricing_unit === 'per_guest_night'

  const submit = async () => {
    if (!offer) return
    setBusy(true)
    const res = await stayApi<PurchaseOutcome & { reason?: string }>(`/api/public/stay/${encodeURIComponent(token)}/upsell`, {
      offer_id: offer.id,
      quantity: qty,
      requested_for: offer.needs_schedule && schedule ? new Date(schedule).toISOString() : null,
      notes,
      pay_now: payNow && !offer.requires_approval,
      method,
    })
    setBusy(false)
    if (!res.ok || !res.data.ok) {
      toast.error(errorMessage(res.data.error, tt))
      return
    }
    setOutcome({
      status: res.data.status,
      title: res.data.title,
      total_amount: Number(res.data.total_amount),
      requires_approval: res.data.requires_approval,
      payment: res.data.payment,
    })
    onDone()
  }

  const orderStatusLabel = (s: UpsellOrderStatus) => tt(`stay.order.${s}`, ORDER_STATUS_LABEL[s])

  return (
    <div className="space-y-4">
      <SectionTitle
        kicker={tt('stay.offers.kicker', 'Para a sua estadia')}
        title={data.phase === 'pre_arrival' ? tt('stay.offers.titlePre', 'Antecipe a sua chegada') : tt('stay.offers.title', 'Ofertas da casa')}
        sub={tt('stay.offers.sub', 'Escolha agora; o valor entra na sua conta ou você paga online.')}
      />

      {data.offers.length === 0 ? (
        <EmptyState
          icon={<Sparkles size={22} strokeWidth={1.5} />}
          title={tt('stay.offers.empty', 'Nenhuma oferta para estas datas.')}
          meta={tt('stay.offers.emptyMeta', 'novas ofertas aparecem perto da chegada')}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {data.offers.map((o, i) => (
            <Reveal key={o.id} delay={i * 0.03}>
              <button
                type="button"
                onClick={() => pick(o)}
                className="card-luxury flex h-full w-full flex-col gap-3 p-5 text-left"
              >
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full glass-subtle text-sage-500">
                    <StayIcon name={o.icon} size={18} />
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-display text-[18px] leading-tight text-ink-700">{o.title}</h3>
                    {o.description ? <p className="mt-1 text-xs leading-relaxed text-ink-400">{o.description}</p> : null}
                  </div>
                </div>
                <div className="mt-auto flex items-end justify-between gap-2">
                  <p>
                    <span className="font-display text-[22px] leading-none text-ink-700">{brl(Number(o.price))}</span>
                    <span className="ml-1 text-[11px] text-ink-400">{tt(`stay.unit.${o.pricing_unit}`, UNIT_LABEL[o.pricing_unit])}</span>
                  </p>
                  {o.requires_approval ? (
                    <span className="cc-badge-meta">
                      <Hourglass size={11} strokeWidth={1.5} />
                      {tt('stay.offers.confirmation', 'Sob confirmação')}
                    </span>
                  ) : (
                    <span className="cc-badge-passive">
                      <Check size={11} strokeWidth={1.5} />
                      {tt('stay.offers.instant', 'Na hora')}
                    </span>
                  )}
                </div>
              </button>
            </Reveal>
          ))}
        </div>
      )}

      {data.orders.length > 0 ? (
        <div className="card-luxury p-5">
          <p className="mono-label mb-3">{tt('stay.offers.mine', 'Suas escolhas')}</p>
          <ul className="divide-y divide-bone-200">
            {data.orders.map((o) => (
              <li key={o.id} className="py-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-bone-100 text-ink-500">
                    <StayIcon name={o.icon} size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-ink-700">{o.title}</p>
                    <p className="truncate font-mono text-[10.5px] text-ink-400">
                      {brl(Number(o.total_amount))} · {tt(`stay.payment.${o.payment_status}`, PAYMENT_STATUS_LABEL[o.payment_status])}
                      {o.requested_for ? ` · ${formatDateTime(o.requested_for)}` : ''}
                    </p>
                  </div>
                  <StatusChip status={o.status} label={orderStatusLabel(o.status)} />
                </div>
                {o.staff_notes && (o.status === 'declined' || o.status === 'confirmed') ? (
                  <p className="ml-11 mt-1.5 text-xs leading-relaxed text-ink-400">{o.staff_notes}</p>
                ) : null}
                {o.payment_status === 'pending' && (o.payment_info?.pix || o.payment_info?.checkoutUrl) ? (
                  <div className="ml-11 mt-2">
                    <PaymentOutcomeView
                      outcome={{ mode: 'live', status: 'pending', pix: o.payment_info.pix, checkoutUrl: o.payment_info.checkoutUrl }}
                      onRefresh={onDone}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <Modal
        open={!!offer}
        onClose={() => setOffer(null)}
        title={offer?.title}
        footer={
          outcome ? (
            <div className="flex justify-end">
              <button type="button" className="cc-btn-secondary" onClick={() => setOffer(null)}>
                {tt('stay.done', 'Concluir')}
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="font-mono text-sm tabular-nums text-ink-700">{brl(total)}</p>
              <div className="flex gap-2">
                <button type="button" className="cc-btn-ghost" onClick={() => setOffer(null)}>
                  {tt('stay.cancel', 'Cancelar')}
                </button>
                <button type="button" className="cc-btn-primary" disabled={busy} onClick={submit}>
                  {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
                  {offer?.requires_approval
                    ? tt('stay.offers.request', 'Solicitar')
                    : payNow
                      ? tt('stay.offers.payNow', 'Pagar agora')
                      : tt('stay.offers.addToFolio', 'Lançar na conta')}
                </button>
              </div>
            </div>
          )
        }
      >
        {offer && !outcome ? (
          <div className="space-y-5">
            {offer.description ? <p className="text-sm leading-relaxed text-ink-500">{offer.description}</p> : null}
            {offer.terms ? <p className="rounded-[12px] bg-bone-100 px-3 py-2 text-xs leading-relaxed text-ink-400">{offer.terms}</p> : null}

            {offer.max_quantity > 1 ? (
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-ink-600">{isGuestUnit ? tt('stay.offers.people', 'Pessoas') : tt('stay.offers.qty', 'Quantidade')}</p>
                <Stepper value={qty} min={1} max={offer.max_quantity} label={tt('stay.offers.qty', 'Quantidade')} onChange={setQty} />
              </div>
            ) : null}

            {offer.needs_schedule ? (
              <div>
                <label className="cc-label" htmlFor="offer-when">
                  <CalendarDays size={12} strokeWidth={1.5} className="mr-1 inline" />
                  {tt('stay.offers.when', 'Data e horário')}
                </label>
                <input
                  id="offer-when"
                  type="datetime-local"
                  className="input text-base sm:text-sm"
                  value={schedule}
                  onChange={(e) => setSchedule(e.target.value)}
                />
              </div>
            ) : null}

            <div>
              <label className="cc-label" htmlFor="offer-notes">{tt('stay.offers.notes', 'Observações')}</label>
              <textarea
                id="offer-notes"
                className="input min-h-[64px] text-base sm:text-sm"
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  offer.category === 'transfer'
                    ? tt('stay.offers.phFlight', 'Número do voo e terminal')
                    : tt('stay.offers.ph', 'Preferências, ocasião especial')
                }
              />
            </div>

            {!offer.requires_approval ? (
              <fieldset className="space-y-2">
                <legend className="cc-label">{tt('stay.offers.payment', 'Pagamento')}</legend>
                {[
                  { v: false, title: tt('stay.offers.payRoom', 'Lançar na conta do quarto'), sub: tt('stay.offers.payRoomSub', 'acerta no check-out') },
                  { v: true, title: tt('stay.offers.payOnline', 'Pagar agora'), sub: tt('stay.offers.payOnlineSub', 'Pix ou cartão') },
                ].map((o) => (
                  <label
                    key={String(o.v)}
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-[14px] border px-3.5 py-3 transition-colors',
                      payNow === o.v ? 'border-sage-500/30 bg-sage-500/[0.07]' : 'border-bone-200 hover:bg-ink-700/[0.03]',
                    )}
                  >
                    <input type="radio" name="offer-pay" className="accent-[var(--color-brand)]" checked={payNow === o.v} onChange={() => setPayNow(o.v)} />
                    <span className="min-w-0">
                      <span className="block text-sm text-ink-700">{o.title}</span>
                      <span className="block text-[11px] text-ink-400">{o.sub}</span>
                    </span>
                  </label>
                ))}
                {payNow ? (
                  <div className="flex gap-2 pt-1">
                    {(['pix', 'card'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMethod(m)}
                        className={cn(
                          'flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-sm transition',
                          method === m ? 'mh-nav-pill text-ink-700' : 'border border-bone-200 text-ink-400',
                        )}
                      >
                        {m === 'pix' ? <QrCode size={14} strokeWidth={1.5} /> : <CreditCard size={14} strokeWidth={1.5} />}
                        {m === 'pix' ? 'Pix' : tt('stay.card', 'Cartão')}
                      </button>
                    ))}
                  </div>
                ) : null}
                {payNow && data.payments.mode === 'demo' ? (
                  <p className="mono-label">{tt('stay.demo.inline', 'modo demonstração · pagamento simulado')}</p>
                ) : null}
              </fieldset>
            ) : (
              <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-400">
                <Hourglass size={13} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                {tt('stay.offers.approvalNote', 'Sujeito à disponibilidade. O valor só entra na conta depois da confirmação da equipe.')}
              </p>
            )}

            <div className="flex items-baseline justify-between border-t border-bone-200 pt-3">
              <p className="text-xs text-ink-400">{unitMultiplierLabel(offer.pricing_unit, offer.multiplier, qty) || tt('stay.offers.perStay', 'por estadia')}</p>
              <p className="font-display text-[22px] text-ink-700">{brl(total)}</p>
            </div>
          </div>
        ) : null}

        {offer && outcome ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-sage-500/10 text-sage-600">
                {outcome.requires_approval ? <Hourglass size={20} strokeWidth={1.5} /> : <CheckCircle2 size={20} strokeWidth={1.5} />}
              </span>
              <div>
                <p className="font-display text-[20px] leading-tight text-ink-700">
                  {outcome.requires_approval ? tt('stay.offers.requested', 'Pedido enviado.') : tt('stay.offers.confirmed', 'Confirmado.')}
                </p>
                <p className="mt-1 text-sm text-ink-400">
                  {outcome.requires_approval
                    ? tt('stay.offers.requestedBody', 'A equipe confirma a disponibilidade e a resposta aparece aqui.')
                    : outcome.payment
                      ? `${outcome.title} · ${brl(outcome.total_amount)}`
                      : `${outcome.title} · ${brl(outcome.total_amount)} ${tt('stay.offers.onFolio', 'lançado na sua conta.')}`}
                </p>
              </div>
            </div>
            {outcome.payment ? <PaymentOutcomeView outcome={outcome.payment} onRefresh={onDone} /> : null}
          </div>
        ) : null}
      </Modal>
    </div>
  )
}

// ─── Check-out expresso ──────────────────────────────────────────────

export function CheckoutSection({
  data, token, onDone, onGo,
}: { data: StayPortal; token: string; onDone: () => void; onGo: (k: StaySectionKey) => void }) {
  const { tt } = useTheme()
  const co = data.checkout
  const state = co.state
  const [method, setMethod] = useState<PayMethod>('pix')
  const [paying, setPaying] = useState(false)
  const [payOutcome, setPayOutcome] = useState<StayChargeOutcome | null>(null)
  const [settleAtDesk, setSettleAtDesk] = useState(false)
  const [nps, setNps] = useState<number | null>(null)
  const [ratings, setRatings] = useState<{ room: number; staff: number; cleanliness: number }>({ room: 0, staff: 0, cleanliness: 0 })
  const [feedback, setFeedback] = useState('')
  const [completing, setCompleting] = useState(false)
  const [result, setResult] = useState<{ status: string } | null>(null)

  const balance = Number(co.balance ?? 0)
  const pendingInfo = state?.payment_status === 'pending' ? state.payment_info : null

  const pay = async () => {
    setPaying(true)
    const res = await stayApi<{ amount: number; payment: StayChargeOutcome | null; opens_on?: string }>(
      `/api/public/stay/${encodeURIComponent(token)}/checkout/pay`,
      { method },
    )
    setPaying(false)
    if (!res.ok || !res.data.ok) {
      toast.error(errorMessage(res.data.error, tt, { opens_on: res.data.opens_on }))
      return
    }
    setPayOutcome(res.data.payment)
    onDone()
  }

  const complete = async () => {
    setCompleting(true)
    const res = await stayApi<{ status: string; balance?: number; opens_on?: string }>(`/api/public/stay/${encodeURIComponent(token)}/checkout`, {
      nps,
      rating_room: ratings.room || null,
      rating_staff: ratings.staff || null,
      rating_cleanliness: ratings.cleanliness || null,
      feedback,
      settle_at_desk: settleAtDesk,
    })
    setCompleting(false)
    if (!res.ok || !res.data.ok) {
      toast.error(errorMessage(res.data.error, tt, { opens_on: res.data.opens_on }))
      return
    }
    setResult({ status: res.data.status })
    onDone()
  }

  const finalStatus = result?.status ?? (state && ['completed', 'scheduled', 'requested'].includes(state.status) ? state.status : null)

  if (finalStatus) {
    return (
      <Reveal>
        <div className="glass-strong liquid-edge rounded-[28px] p-7 text-center">
          <span className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-sage-500/10 ring-1 ring-inset ring-sage-500/20">
            {finalStatus === 'requested' ? <ConciergeBell size={26} strokeWidth={1.5} className="text-sage-600" /> : <CheckCircle2 size={26} strokeWidth={1.5} className="text-sage-600" />}
          </span>
          <p className="kicker mb-2">{tt('stay.co.kicker', 'Check-out expresso')}</p>
          <h2 className="font-display text-[28px] leading-tight text-ink-700">
            {finalStatus === 'completed'
              ? `${tt('stay.co.doneTitle', 'Boa viagem')}${data.guest.first_name ? `, ${data.guest.first_name}` : ''}.`
              : finalStatus === 'scheduled'
                ? tt('stay.co.scheduledTitle', 'Saída registrada.')
                : tt('stay.co.requestedTitle', 'A recepção finaliza com você.')}
          </h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-ink-400">
            {finalStatus === 'completed'
              ? tt('stay.co.doneBody', 'Check-out concluído. Deixe a chave na recepção ou no quarto.')
              : finalStatus === 'scheduled'
                ? `${tt('stay.co.scheduledBody', 'Conta quitada. No dia')} ${formatDayMonth(data.reservation.check_out_date)} ${tt('stay.co.scheduledBody2', 'é só deixar a chave até as')} ${data.hotel.check_out_time}.`
                : `${tt('stay.co.requestedBody', 'Seu pedido de saída chegou. O saldo de')} ${brl(balance)} ${tt('stay.co.requestedBody2', 'é acertado na recepção.')}`}
          </p>
          {finalStatus === 'scheduled' && co.departure_day ? (
            <button type="button" className="cc-btn-secondary mt-5" disabled={completing} onClick={complete}>
              {completing ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <DoorOpen size={14} strokeWidth={1.5} />}
              {tt('stay.co.finishNow', 'Concluir saída agora')}
            </button>
          ) : null}
        </div>
      </Reveal>
    )
  }

  if (!co.available) {
    return (
      <div className="space-y-4">
        <SectionTitle kicker={tt('stay.co.kicker', 'Check-out expresso')} title={tt('stay.co.title', 'Saída sem fila')} />
        <EmptyState
          icon={<DoorOpen size={22} strokeWidth={1.5} />}
          title={`${tt('stay.co.opensOn', 'Disponível a partir de')} ${formatDayMonth(co.opens_on)}.`}
          description={tt('stay.co.opensOnBody', 'Na véspera da saída você revisa a conta, paga e avalia a estadia por aqui.')}
          meta={`${tt('stay.checkOut', 'Saída')} · ${formatDayMonth(data.reservation.check_out_date)} · ${data.hotel.check_out_time}`}
        />
      </div>
    )
  }

  const canComplete = balance <= 0.005 || settleAtDesk

  return (
    <div className="space-y-4">
      <SectionTitle
        kicker={tt('stay.co.kicker', 'Check-out expresso')}
        title={tt('stay.co.title', 'Saída sem fila')}
        sub={`${tt('stay.co.sub', 'Saída até as')} ${data.hotel.check_out_time} · ${formatDayMonth(data.reservation.check_out_date)}`}
      />

      {/* 1 · Conta */}
      <Reveal>
        <div className="card-luxury p-5">
          <StepHead n={1} title={tt('stay.co.step1', 'Revise sua conta')} done />
          <div className="mt-3 space-y-1.5 text-sm">
            <div className="flex justify-between text-ink-400">
              <span>{tt('stay.folio.charges', 'Lançamentos')}</span>
              <span className="font-mono tabular-nums">{brl(Number(data.folio?.total_charges ?? 0))}</span>
            </div>
            <div className="flex justify-between text-ink-400">
              <span>{tt('stay.folio.payments', 'Pagos')}</span>
              <span className="font-mono tabular-nums text-sage-600">− {brl(Number(data.folio?.total_payments ?? 0))}</span>
            </div>
            <div className="flex justify-between font-medium text-ink-700">
              <span>{tt('stay.folio.balance', 'Saldo')}</span>
              <span className="font-mono tabular-nums">{brl(balance)}</span>
            </div>
          </div>
          <button type="button" className="mt-3 inline-flex items-center gap-1 text-xs text-ink-400 hover:text-ink-700" onClick={() => onGo('folio')}>
            {tt('stay.co.seeItems', 'Ver lançamentos')}
            <ChevronRight size={13} strokeWidth={1.5} />
          </button>
        </div>
      </Reveal>

      {/* 2 · Pagamento */}
      <Reveal delay={0.05}>
        <div className="card-luxury p-5">
          <StepHead n={2} title={tt('stay.co.step2', 'Pagamento')} done={balance <= 0.005} />
          {balance <= 0.005 ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-sage-600">
              <CheckCircle2 size={16} strokeWidth={1.5} />
              {tt('stay.co.settled', 'Conta quitada.')}
            </p>
          ) : (
            <div className="mt-3 space-y-3">
              {payOutcome ? (
                <PaymentOutcomeView outcome={payOutcome} onRefresh={onDone} />
              ) : pendingInfo && (pendingInfo.pix || pendingInfo.checkoutUrl) ? (
                <PaymentOutcomeView outcome={{ mode: 'live', status: 'pending', pix: pendingInfo.pix, checkoutUrl: pendingInfo.checkoutUrl }} onRefresh={onDone} />
              ) : null}
              {!settleAtDesk && (!payOutcome || payOutcome.status === 'failed') ? (
                <>
                  <div className="flex gap-2">
                    {(['pix', 'card'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMethod(m)}
                        className={cn(
                          'flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-sm transition',
                          method === m ? 'mh-nav-pill text-ink-700' : 'border border-bone-200 text-ink-400',
                        )}
                      >
                        {m === 'pix' ? <QrCode size={14} strokeWidth={1.5} /> : <CreditCard size={14} strokeWidth={1.5} />}
                        {m === 'pix' ? 'Pix' : tt('stay.card', 'Cartão')}
                      </button>
                    ))}
                  </div>
                  <button type="button" className="cc-btn-secondary w-full" disabled={paying} onClick={pay}>
                    {paying ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
                    {tt('stay.co.pay', 'Pagar')} {brl(balance)}
                  </button>
                  {data.payments.mode === 'demo' ? (
                    <p className="mono-label text-center">{tt('stay.demo.inline', 'modo demonstração · pagamento simulado')}</p>
                  ) : null}
                </>
              ) : null}
              <label className="flex cursor-pointer items-center gap-2.5 pt-1 text-sm text-ink-500">
                <input type="checkbox" className="accent-[var(--color-brand)]" checked={settleAtDesk} onChange={(e) => setSettleAtDesk(e.target.checked)} />
                {tt('stay.co.atDesk', 'Prefiro acertar na recepção')}
              </label>
            </div>
          )}
        </div>
      </Reveal>

      {/* 3 · Avaliação */}
      <Reveal delay={0.1}>
        <div className="card-luxury p-5">
          <StepHead n={3} title={tt('stay.co.step3', 'Como foi a estadia?')} done={nps !== null} />
          <p className="mt-3 text-sm text-ink-500">
            {tt('stay.co.npsQ', 'De 0 a 10, quanto você recomendaria o')} {data.hotel.name}?
          </p>
          <div className="mt-2 grid grid-cols-11 gap-1" role="radiogroup" aria-label="NPS">
            {Array.from({ length: 11 }).map((_, n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={nps === n}
                onClick={() => setNps(n)}
                className={cn(
                  'aspect-square rounded-full font-mono text-[12px] tabular-nums transition',
                  nps === n ? 'bg-ink-700 text-bone-100' : 'border border-bone-200 text-ink-500 hover:bg-white/60',
                )}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="mt-1 flex justify-between font-mono text-[10px] text-ink-300">
            <span>{tt('stay.co.npsLow', 'pouco provável')}</span>
            <span>{tt('stay.co.npsHigh', 'muito provável')}</span>
          </div>

          <div className="mt-4 space-y-2">
            {([
              ['room', tt('stay.co.rRoom', 'Quarto')],
              ['staff', tt('stay.co.rStaff', 'Equipe')],
              ['cleanliness', tt('stay.co.rClean', 'Limpeza')],
            ] as const).map(([k, label]) => (
              <div key={k} className="flex items-center justify-between gap-3">
                <span className="text-sm text-ink-500">{label}</span>
                <div className="flex gap-0.5" role="radiogroup" aria-label={label}>
                  {[1, 2, 3, 4, 5].map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={ratings[k] === s}
                      aria-label={`${label} ${s}`}
                      onClick={() => setRatings((r) => ({ ...r, [k]: s }))}
                      className="p-1 text-clay-400 transition hover:scale-105"
                    >
                      <Star size={18} strokeWidth={1.5} className={cn(ratings[k] >= s ? 'fill-current' : 'fill-transparent text-ink-200')} />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <label className="cc-label mt-4" htmlFor="co-feedback">{tt('stay.co.comment', 'Comentário (opcional)')}</label>
          <textarea
            id="co-feedback"
            className="input min-h-[72px] text-base sm:text-sm"
            maxLength={1000}
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            placeholder={tt('stay.co.commentPh', 'O que tornou a estadia especial, ou o que podemos melhorar')}
          />
        </div>
      </Reveal>

      <button type="button" className="cc-btn-primary w-full !py-3.5 !text-[15px]" disabled={!canComplete || completing} onClick={complete}>
        {completing ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> : <DoorOpen size={16} strokeWidth={1.5} />}
        {co.departure_day ? tt('stay.co.finish', 'Concluir check-out') : tt('stay.co.schedule', 'Registrar saída expressa')}
      </button>
      {!canComplete ? (
        <p className="text-center text-xs text-ink-400">{tt('stay.co.payFirst', 'Pague o saldo ou escolha acertar na recepção para concluir.')}</p>
      ) : null}
    </div>
  )
}

function StepHead({ n, title, done }: { n: number; title: string; done?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className={cn(
          'flex h-6 w-6 items-center justify-center rounded-full font-mono text-[10px]',
          done ? 'bg-sage-500/15 text-sage-600' : 'bg-bone-100 text-ink-400',
        )}
      >
        {done ? <Check size={12} strokeWidth={1.5} /> : `0${n}`}
      </span>
      <h3 className="font-display text-[18px] leading-tight text-ink-700">{title}</h3>
    </div>
  )
}
