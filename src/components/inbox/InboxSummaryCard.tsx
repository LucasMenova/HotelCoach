'use client'

/**
 * Card da inbox para o painel do gerente: não lidas, aguardando resposta,
 * espera mais antiga e as 3 conversas mais recentes (RPC inbox_summary).
 *
 * Uso: <InboxSummaryCard /> (lê a propriedade atual do contexto).
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, Inbox } from 'lucide-react'
import { useProperty } from '@/contexts/PropertyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import type { InboxSummary } from '@/lib/integrations/messaging/types'
import { ConversationRow, fmtTime } from './inbox-ui'

function waitingFor(iso: string | null): string | null {
  if (!iso) return null
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return h < 24 ? `${h} h ${min % 60} min` : `desde ${fmtTime(iso)}`
}

export function InboxSummaryCard({ className }: { className?: string }) {
  const { currentProperty, loading: propertyLoading } = useProperty()
  const propertyId = currentProperty?.id
  const { tt } = useTheme()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<InboxSummary | null>(null)

  useEffect(() => {
    if (propertyLoading) return
    if (!propertyId) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    void (async () => {
      try {
        const { data: r, error } = await supabase.rpc('inbox_summary', { p_property_id: propertyId })
        if (!cancelled && !error && r) setData(r as InboxSummary)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [propertyId, propertyLoading])

  const waiting = waitingFor(data?.oldest_waiting_at ?? null)

  return (
    <section className={cn('card-luxury p-5 flex flex-col gap-4', className)} aria-label={tt('nav.inbox', 'Inbox')}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full glass-subtle text-sage-500">
          <Inbox size={18} strokeWidth={1.5} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="kicker">{tt('inbox.cardKicker', 'Hóspedes')}</p>
          <h2 className="font-display text-lg text-ink-700 leading-tight">{tt('nav.inbox', 'Inbox')}</h2>
        </div>
        <Link href="/manager/inbox" className="cc-btn-ghost !py-1.5 !px-3 !text-xs">
          {tt('inbox.openInbox', 'Abrir')}
          <ArrowRight size={12} strokeWidth={1.5} />
        </Link>
      </div>

      {loading ? (
        <div className="space-y-2">
          <div className="h-12 rounded-[14px] skeleton-shimmer" />
          <div className="h-10 rounded-[14px] skeleton-shimmer" />
        </div>
      ) : !data ? (
        <p className="text-sm text-ink-400">{tt('inbox.cardUnavailable', 'Inbox indisponível agora.')}</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: tt('inbox.unread', 'Não lidas'), value: data.unread_conversations },
              { label: tt('inbox.awaitingShort', 'Aguardando'), value: data.awaiting_reply },
              { label: tt('inbox.mine', 'Minhas'), value: data.mine },
            ].map((s) => (
              <div key={s.label} className="glass-subtle px-3 py-2">
                <p className="mono-label !text-[10px]">{s.label}</p>
                <p className="font-display text-2xl text-ink-700 leading-none mt-1 tabular-nums">{s.value}</p>
              </div>
            ))}
          </div>
          {waiting ? (
            <p className="mono-label !text-[10px]">
              {tt('inbox.oldestWaiting', 'espera mais antiga')} · {waiting}
            </p>
          ) : null}
          {data.latest.length ? (
            <div className="-mx-2">
              {data.latest.map((c) => (
                <ConversationRow key={c.id} c={c} href={`/manager/inbox?c=${encodeURIComponent(c.id)}`} compact />
              ))}
            </div>
          ) : (
            <p className="font-display text-[17px] text-ink-700">{tt('inbox.emptyUnread', 'Nada requer você.')}</p>
          )}
        </>
      )}
    </section>
  )
}

export default InboxSummaryCard
