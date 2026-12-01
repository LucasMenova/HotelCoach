'use client'

/**
 * Nova conversa: busca reservas (hospedados, chegadas próximas, saídas
 * recentes) e abre a conversa do hóspede — existente ou rascunho.
 */
import { useEffect, useState } from 'react'
import { Loader2, Mail, Phone, Search } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { supabase } from '@/lib/supabase'
import { useTheme } from '@/contexts/ThemeContext'
import { GuestAvatar, fmtShortDate } from '@/components/inbox/inbox-ui'
import type { DraftTarget } from './ThreadPane'

type Hit = {
  reservation_id: string
  reservation_code: string
  status: string
  check_in_date: string | null
  check_out_date: string | null
  guest_id: string
  guest_name: string
  phone: string | null
  email: string | null
}

const STATUS_LABEL: Record<string, string> = {
  checked_in: 'hospedado',
  confirmed: 'confirmada',
  tentative: 'pré-reserva',
  checked_out: 'saiu',
  no_show: 'no-show',
}

export function NewConversationModal({
  open,
  propertyId,
  onClose,
  onPick,
}: {
  open: boolean
  propertyId: string
  onClose: () => void
  onPick: (target: DraftTarget) => void
}) {
  const { tt } = useTheme()
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    const t = setTimeout(async () => {
      try {
        const { data, error } = await supabase.rpc('inbox_search_reservations', {
          p_property_id: propertyId,
          p_query: q.trim() || null,
        })
        if (!cancelled && !error && Array.isArray(data)) setHits(data as Hit[])
      } finally {
        if (!cancelled) setLoading(false)
      }
    }, 220)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [open, q, propertyId])

  useEffect(() => {
    if (!open) setQ('')
  }, [open])

  return (
    <Modal open={open} onClose={onClose} title={tt('inbox.newConversation', 'Nova conversa')}>
      <div className="space-y-4">
        <div className="relative">
          <Search size={14} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none z-10" />
          <input
            autoFocus
            className="input !rounded-full !pl-10 !py-2.5"
            placeholder={tt('inbox.searchReservation', 'Hóspede, código ou e-mail')}
            aria-label={tt('inbox.searchReservation', 'Hóspede, código ou e-mail')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <p className="kicker">{q.trim() ? tt('inbox.results', 'Resultados') : tt('inbox.suggestedStays', 'Hospedados e próximas chegadas')}</p>
        <div className="max-h-[50vh] overflow-y-auto -mx-2 space-y-0.5">
          {loading && !hits.length ? (
            <div className="flex justify-center py-8 text-ink-400">
              <Loader2 size={18} strokeWidth={1.5} className="animate-spin" />
            </div>
          ) : hits.length === 0 ? (
            <p className="text-sm text-ink-400 text-center py-8">{tt('inbox.noReservations', 'Nenhuma reserva encontrada.')}</p>
          ) : (
            hits.map((h) => (
              <button
                key={h.reservation_id}
                type="button"
                onClick={() => onPick(h)}
                className="w-full text-left px-2 py-2.5 flex items-center gap-3 rounded-[16px] hover:bg-white/45 dark:hover:bg-white/[0.05] transition-colors duration-mh-fast ease-mh"
              >
                <GuestAvatar name={h.guest_name} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-ink-700 truncate">{h.guest_name}</span>
                  <span className="mono-label !text-[10px]">
                    {h.reservation_code} · {STATUS_LABEL[h.status] ?? h.status} · {fmtShortDate(h.check_in_date)} → {fmtShortDate(h.check_out_date)}
                  </span>
                </span>
                <span className="flex items-center gap-1.5 text-ink-400">
                  {h.phone ? <Phone size={13} strokeWidth={1.5} aria-label="telefone" /> : null}
                  {h.email ? <Mail size={13} strokeWidth={1.5} aria-label="e-mail" /> : null}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </Modal>
  )
}
