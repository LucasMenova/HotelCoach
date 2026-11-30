'use client'

/**
 * Card "Portal do hóspede" para o detalhe da reserva
 * (/manager/reservations/[id]) — link (aberturas, envio), ações de envio,
 * pedidos de upsell, solicitações e check-out expresso da reserva.
 *
 * Uso: <ReservationPortalCard reservationId={reservation.id} hasPhone={!!guest?.phone} hasEmail={!!guest?.email} />
 * Dados: RPC stay_reservation_summary (migration 108).
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ConciergeBell, DoorOpen, Link2, Sparkles, Star } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { cn, getBcpLocaleNow } from '@/lib/utils'
import { StayIcon } from './icons'
import { PortalLinkActions } from './PortalLinkActions'
import {
  ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL, REQUEST_STATUS_LABEL, brl,
  type RequestStatus, type StayPhase, type UpsellOrderRow,
} from '@/lib/stay/types'

type Summary = {
  reservation_id: string
  phase: StayPhase
  link: { path: string; expires_at: string; open_count: number; last_opened_at: string | null; sent_at: string | null; sent_via: string | null } | null
  orders: UpsellOrderRow[]
  requests: { id: string; category: string; label: string; note: string | null; status: RequestStatus; created_at: string }[]
  checkout: { status: string; nps_score: number | null; feedback: string | null; amount_paid: number; completed_at: string | null; requested_at: string | null } | null
}

const fmt = (ts: string) =>
  new Date(ts).toLocaleString(getBcpLocaleNow(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).replace('.', '')

export function ReservationPortalCard({
  reservationId,
  hasPhone = true,
  hasEmail = true,
  className,
}: {
  reservationId: string
  hasPhone?: boolean
  hasEmail?: boolean
  className?: string
}) {
  const { tt } = useTheme()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Summary | null>(null)

  const load = useCallback(async () => {
    if (!reservationId) return
    setLoading(true)
    try {
      const { data: r, error } = await supabase.rpc('stay_reservation_summary', { p_reservation_id: reservationId })
      if (!error && r) setData(r as Summary)
    } finally {
      setLoading(false)
    }
  }, [reservationId])

  useEffect(() => {
    void load()
  }, [load])

  if (loading && !data) return <div className={cn('h-40 rounded-[20px] skeleton-shimmer', className)} />
  if (!data || data.phase === 'closed') return null

  return (
    <section className={cn('card-luxury space-y-4 p-5', className)} aria-label={tt('stayCard.title', 'Portal do hóspede')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="kicker mb-1 inline-flex items-center gap-1.5">
            <Link2 size={12} strokeWidth={1.5} />
            {tt('stayCard.title', 'Portal do hóspede')}
          </p>
          <p className="text-xs text-ink-400">
            {data.link
              ? [
                  data.link.open_count > 0
                    ? `${tt('stayCard.opened', 'aberto')} ${data.link.open_count}x${data.link.last_opened_at ? ` · ${tt('stayCard.last', 'último')} ${fmt(data.link.last_opened_at)}` : ''}`
                    : tt('stayCard.notOpened', 'ainda não aberto'),
                  data.link.sent_at ? `${tt('stayCard.sent', 'enviado')} ${fmt(data.link.sent_at)}${data.link.sent_via ? ` · ${data.link.sent_via}` : ''}` : null,
                ].filter(Boolean).join(' · ')
              : tt('stayCard.noLink', 'Link ainda não gerado.')}
          </p>
        </div>
        <PortalLinkActions reservationId={reservationId} hasPhone={hasPhone} hasEmail={hasEmail} onSent={() => load()} />
      </div>

      {data.orders.length > 0 ? (
        <div>
          <p className="mono-label mb-2 inline-flex items-center gap-1.5">
            <Sparkles size={11} strokeWidth={1.5} />
            {tt('stayCard.orders', 'Upsell')}
          </p>
          <ul className="divide-y divide-bone-200">
            {data.orders.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2">
                <StayIcon name={o.icon} size={15} className="shrink-0 text-sage-500" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-ink-700">{o.title}</p>
                  <p className="truncate font-mono text-[10.5px] text-ink-400">
                    {brl(Number(o.total_amount))} · {tt(`stay.payment.${o.payment_status}`, PAYMENT_STATUS_LABEL[o.payment_status])}
                  </p>
                </div>
                <span className={o.status === 'requested' ? 'cc-badge-attention' : o.status === 'confirmed' || o.status === 'fulfilled' ? 'cc-badge-passive' : 'cc-badge-meta'}>
                  {tt(`upsell.status.${o.status}`, ORDER_STATUS_LABEL[o.status])}
                </span>
              </li>
            ))}
          </ul>
          <Link href="/manager/upsell" className="mt-1 inline-flex items-center gap-1 text-xs text-ink-400 hover:text-ink-700">
            {tt('stayCard.manage', 'Aprovar e gerenciar')}
            <ArrowUpRight size={12} strokeWidth={1.5} />
          </Link>
        </div>
      ) : null}

      {data.requests.length > 0 ? (
        <div>
          <p className="mono-label mb-2 inline-flex items-center gap-1.5">
            <ConciergeBell size={11} strokeWidth={1.5} />
            {tt('stayCard.requests', 'Solicitações')}
          </p>
          <ul className="space-y-1.5">
            {data.requests.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-ink-600">
                  {r.label}
                  {r.note ? <span className="text-ink-400"> · {r.note}</span> : null}
                </span>
                <span className={r.status === 'done' ? 'cc-badge-passive' : 'cc-badge-meta'}>
                  {tt(`stay.request.${r.status}`, REQUEST_STATUS_LABEL[r.status])}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {data.checkout ? (
        <div className="flex items-start gap-3 rounded-[14px] bg-bone-100 px-4 py-3">
          <DoorOpen size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-400" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="text-ink-700">
              {data.checkout.status === 'completed'
                ? tt('stayCard.coDone', 'Check-out expresso concluído')
                : data.checkout.status === 'scheduled'
                  ? tt('stayCard.coScheduled', 'Saída expressa agendada')
                  : data.checkout.status === 'requested'
                    ? tt('stayCard.coRequested', 'Saída pedida · saldo na recepção')
                    : tt('stayCard.coStarted', 'Check-out expresso iniciado')}
              {data.checkout.completed_at || data.checkout.requested_at ? (
                <span className="text-ink-400"> · {fmt((data.checkout.completed_at ?? data.checkout.requested_at) as string)}</span>
              ) : null}
            </p>
            {data.checkout.feedback ? <p className="mt-0.5 line-clamp-2 text-xs italic text-ink-400">“{data.checkout.feedback}”</p> : null}
          </div>
          {data.checkout.nps_score != null ? (
            <span className="flex shrink-0 items-center gap-1 font-mono text-xs text-ink-600">
              <Star size={12} strokeWidth={1.5} className="fill-current text-clay-400" />
              {data.checkout.nps_score}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
