'use client'

/**
 * Resultado da busca: um cartão por tipo de quarto (fotos, tamanho,
 * ocupação, comodidades) com as tarifas vendáveis — plano flexível com
 * café, não reembolsável, só hospedagem e pacotes — com política de
 * cancelamento visível e preço total com taxas (Lei 10.962/2004).
 */
import { useState } from 'react'
import {
  BedDouble, Check, ChevronLeft, ChevronRight, Coffee, Gift, Minus, Plus, Ruler, ShieldCheck, ShieldOff, Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { formatBRL, formatDateTime, mealPlanLabel } from '@/lib/booking/format'
import type { EngineRoomType, Offer } from '@/lib/booking/types'
import { errorText } from './engine-client'

export function offerKey(roomTypeId: string, o: Pick<Offer, 'rate_plan_id' | 'package_id'>) {
  return `${roomTypeId}|${o.rate_plan_id}|${o.package_id ?? ''}`
}

function Gallery({ rt }: { rt: EngineRoomType }) {
  const { tt } = useTheme()
  const [i, setI] = useState(0)
  const photos = rt.photo_urls ?? []
  if (photos.length === 0) {
    return (
      <div className="relative flex h-48 items-center justify-center overflow-hidden rounded-[20px] bg-gradient-to-br from-sage-500/15 via-bone-100 to-clay-400/10 sm:h-full sm:min-h-[220px]">
        <BedDouble size={32} strokeWidth={1.5} className="text-sage-600/60" />
      </div>
    )
  }
  return (
    <div className="group relative h-52 overflow-hidden rounded-[20px] bg-ink-700 sm:h-full sm:min-h-[240px]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photos[i]}
        alt={`${rt.name} · ${tt('book.room.photo', 'foto')} ${i + 1}`}
        loading="lazy"
        className="absolute inset-0 h-full w-full object-cover"
      />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-ink-900/45 via-transparent to-transparent" />
      {photos.length > 1 && (
        <>
          <button
            type="button"
            onClick={() => setI((i - 1 + photos.length) % photos.length)}
            aria-label={tt('book.room.prevPhoto', 'Foto anterior')}
            className="absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-bone-50/85 text-ink-700 opacity-0 transition-opacity duration-mh-fast focus-visible:opacity-100 group-hover:opacity-100"
          >
            <ChevronLeft size={16} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={() => setI((i + 1) % photos.length)}
            aria-label={tt('book.room.nextPhoto', 'Próxima foto')}
            className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-bone-50/85 text-ink-700 opacity-0 transition-opacity duration-mh-fast focus-visible:opacity-100 group-hover:opacity-100"
          >
            <ChevronRight size={16} strokeWidth={1.5} />
          </button>
          <span className="absolute bottom-3 right-3 rounded-full bg-ink-900/55 px-2 py-0.5 font-mono text-[10px] text-bone-50">
            {i + 1}/{photos.length}
          </span>
        </>
      )}
    </div>
  )
}

function PolicyLine({ offer }: { offer: Offer }) {
  const { tt, language } = useTheme()
  if (!offer.policy.refundable) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-400">
        <ShieldOff size={13} strokeWidth={1.5} />
        {tt('book.offer.nonRefundable', 'Não reembolsável')}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-sage-700 dark:text-sage-300">
      <ShieldCheck size={13} strokeWidth={1.5} />
      {offer.policy.free_until
        ? tt('book.offer.freeUntil', 'Cancelamento grátis até {d}').replace('{d}', formatDateTime(offer.policy.free_until, language))
        : tt('book.offer.refundable', 'Reembolsável')}
    </span>
  )
}

function OfferRow({
  offer,
  nights,
  count,
  maxed,
  onAdd,
  onRemove,
}: {
  offer: Offer
  nights: number
  count: number
  maxed: boolean
  onAdd: () => void
  onRemove: () => void
}) {
  const { tt } = useTheme()
  const struck =
    offer.discount + offer.promo_discount > 0 && offer.net > 0 ? Math.round(offer.subtotal * (offer.total / offer.net)) : null
  const perks = offer.perks.filter((p) => !(p === 'breakfast' && offer.meal_plan !== 'ep'))
  const canAdd = offer.ok && !maxed && count < offer.available
  return (
    <li
      className={cn(
        'flex flex-col gap-3 rounded-[18px] border border-bone-200/80 bg-bone-50/50 p-4 transition-colors duration-mh-fast dark:bg-bone-100/[0.03] sm:flex-row sm:items-center sm:justify-between',
        count > 0 && 'border-[color:var(--book-accent,#BF5216)]/40 bg-[rgba(var(--book-accent-rgb,191,82,22),0.05)]',
        !offer.ok && 'opacity-70',
      )}
    >
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {offer.kind === 'package' && <Gift size={14} strokeWidth={1.5} className="text-clay-500" />}
          <p className="font-display text-[17px] leading-tight text-ink-700">
            {offer.package_name ?? offer.rate_plan_name}
          </p>
          {offer.kind === 'package' && <span className="cc-badge-meta">{tt('book.offer.package', 'Pacote')}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-400">
            <Coffee size={13} strokeWidth={1.5} />
            {mealPlanLabel(offer.meal_plan, tt)}
          </span>
          <PolicyLine offer={offer} />
          {perks.map((p) => (
            <span key={p} className="inline-flex items-center gap-1 text-[12px] text-ink-400">
              <Check size={12} strokeWidth={1.5} />
              {p === 'parking'
                ? tt('book.perk.parking', 'Estacionamento')
                : p === 'late_checkout'
                  ? tt('book.perk.late', 'Late check-out')
                  : tt('book.perk.breakfast', 'Café da manhã')}
            </span>
          ))}
        </div>
        {offer.description && offer.kind === 'package' && (
          <p className="line-clamp-2 max-w-md text-[12px] leading-relaxed text-ink-400">{offer.description}</p>
        )}
        {!offer.ok && <p className="text-[12px] text-status-alert-text">{errorText(offer.reason ?? undefined, tt, offer.reason_value)}</p>}
        {offer.ok && offer.available <= 2 && (
          <p className="mono-label text-clay-500">
            {offer.available === 1 ? tt('book.offer.lastOne', 'último quarto') : tt('book.offer.lastTwo', 'restam 2 quartos')}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-end justify-between gap-4 sm:flex-col sm:items-end">
        <div className="text-right">
          {struck != null && <p className="text-[12px] tabular-nums text-ink-300 line-through">{formatBRL(struck, 0)}</p>}
          <p className="font-display text-[24px] leading-none tabular-nums text-ink-700">{formatBRL(offer.total)}</p>
          <p className="mt-1 text-[11px] text-ink-400">
            {nights === 1
              ? tt('book.offer.oneNight', '1 noite · taxas inclusas')
              : tt('book.offer.nights', '{n} noites · {avg}/noite · taxas inclusas')
                  .replace('{n}', String(nights))
                  .replace('{avg}', formatBRL(offer.nightly_avg ?? 0, 0))}
          </p>
        </div>
        {count === 0 ? (
          <button type="button" onClick={onAdd} disabled={!canAdd} className="cc-btn-primary h-10 !px-5 !text-sm">
            {tt('book.offer.select', 'Selecionar')}
          </button>
        ) : (
          <div className="flex h-10 items-center gap-1 rounded-full border border-bone-200 bg-bone-100 px-1" role="group">
            <button
              type="button"
              onClick={onRemove}
              aria-label={tt('book.offer.remove', 'Remover quarto')}
              className="tap-press flex h-8 w-8 items-center justify-center rounded-full text-ink-500 hover:bg-ink-700/5"
            >
              <Minus size={14} strokeWidth={1.5} />
            </button>
            <span className="min-w-[2ch] text-center font-display text-[16px] tabular-nums text-ink-700" aria-live="polite">
              {count}
            </span>
            <button
              type="button"
              onClick={onAdd}
              disabled={!canAdd}
              aria-label={tt('book.offer.addAnother', 'Adicionar outro quarto')}
              className="tap-press flex h-8 w-8 items-center justify-center rounded-full text-ink-500 hover:bg-ink-700/5 disabled:opacity-30"
            >
              <Plus size={14} strokeWidth={1.5} />
            </button>
          </div>
        )}
      </div>
    </li>
  )
}

export function RoomOffersCard({
  rt,
  offers,
  available,
  fits,
  nights,
  counts,
  cartFull,
  highlight,
  onAdd,
  onRemove,
}: {
  rt: EngineRoomType
  offers: Offer[]
  available: number
  fits: boolean
  nights: number
  counts: Record<string, number>
  cartFull: boolean
  highlight?: boolean
  onAdd: (o: Offer) => void
  onRemove: (o: Offer) => void
}) {
  const { tt } = useTheme()
  const inCartForType = Object.entries(counts)
    .filter(([k]) => k.startsWith(`${rt.id}|`))
    .reduce((s, [, v]) => s + v, 0)
  const sellable = offers.filter((o) => o.ok)
  const visible = sellable.length > 0 ? offers.filter((o) => o.ok || o.reason !== 'sold_out') : offers
  return (
    <article
      id={`rt-${rt.id}`}
      className={cn(
        'card-luxury scroll-mt-24 overflow-hidden p-3 sm:p-4',
        highlight && 'ring-2 ring-[color:var(--book-accent,#BF5216)]/50',
      )}
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)]">
        <Gallery rt={rt} />
        <div className="flex min-w-0 flex-col gap-4 p-1 sm:p-2">
          <div>
            <div className="flex items-start justify-between gap-3">
              <h3 className="font-display text-[24px] leading-tight tracking-[-0.015em] text-ink-700">{rt.name}</h3>
              <span className={cn('mono-label shrink-0', available <= 2 && available > 0 && 'text-clay-500')}>
                {available > 0
                  ? tt('book.room.left', '{n} livres').replace('{n}', String(Math.max(0, available - inCartForType)))
                  : tt('book.room.soldOut', 'esgotado')}
              </span>
            </div>
            {rt.description && <p className="mt-1.5 text-sm leading-relaxed text-ink-400">{rt.description}</p>}
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="cc-badge-meta">
                <Users size={12} strokeWidth={1.5} />
                {tt('book.room.upTo', 'Até {n}').replace('{n}', String(rt.max_occupancy))}
              </span>
              {rt.size_sqm ? (
                <span className="cc-badge-meta">
                  <Ruler size={12} strokeWidth={1.5} />
                  {rt.size_sqm} m²
                </span>
              ) : null}
              {rt.amenities.slice(0, 5).map((a) => (
                <span key={a} className="cc-badge-meta">
                  {a}
                </span>
              ))}
            </div>
          </div>
          {!fits ? (
            <p className="rounded-[14px] bg-bone-100 px-4 py-3 text-sm text-ink-500 dark:bg-bone-100/5">
              {tt('book.room.noFit', 'Acomoda até {a} adultos e {c} crianças por quarto.')
                .replace('{a}', String(rt.max_adults))
                .replace('{c}', String(rt.max_children))}
            </p>
          ) : visible.length === 0 ? (
            <p className="rounded-[14px] bg-bone-100 px-4 py-3 text-sm text-ink-500 dark:bg-bone-100/5">
              {tt('book.room.noRates', 'Sem tarifa disponível para estas datas.')}
            </p>
          ) : (
            <ul className="space-y-2.5">
              {visible.map((o) => {
                const k = offerKey(rt.id, o)
                return (
                  <OfferRow
                    key={k}
                    offer={o}
                    nights={nights}
                    count={counts[k] ?? 0}
                    maxed={cartFull || inCartForType >= available}
                    onAdd={() => onAdd(o)}
                    onRemove={() => onRemove(o)}
                  />
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </article>
  )
}
