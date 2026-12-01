'use client'

/**
 * Ações "Enviar link do portal" (WhatsApp / e-mail / copiar) para uma
 * reserva. Chama POST /api/stay/send-link, que gera/reaproveita o token e
 * envia via sendGuestMessage. Sem mensageria conectada o envio é registrado
 * em modo demonstração e o link vai para a área de transferência.
 */

import { useState } from 'react'
import { Link2, Loader2, Mail, MessageCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import { useTheme } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'
import type { SendLinkResult } from '@/lib/stay/types'

type Channel = 'whatsapp' | 'email' | 'copy'

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function PortalLinkActions({
  reservationId,
  hasPhone = true,
  hasEmail = true,
  onSent,
  size = 'sm',
  className,
}: {
  reservationId: string
  hasPhone?: boolean
  hasEmail?: boolean
  onSent?: (r: Extract<SendLinkResult, { ok: true }>) => void
  size?: 'sm' | 'md'
  className?: string
}) {
  const { tt } = useTheme()
  const [busy, setBusy] = useState<Channel | null>(null)

  const send = async (channel: Channel) => {
    setBusy(channel)
    try {
      const res = await fetch('/api/stay/send-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservation_id: reservationId, channel }),
      })
      const json = (await res.json().catch(() => ({ ok: false, error: 'unavailable' }))) as SendLinkResult
      if (!json.ok) {
        const msg =
          json.error === 'missing_phone'
            ? tt('stayLink.err.phone', 'Hóspede sem telefone cadastrado.')
            : json.error === 'missing_email'
              ? tt('stayLink.err.email', 'Hóspede sem e-mail cadastrado.')
              : json.error === 'missing_contact'
                ? tt('stayLink.err.contact', 'Hóspede sem telefone ou e-mail.')
                : json.error === 'reservation_closed'
                  ? tt('stayLink.err.closed', 'Reserva cancelada não tem portal.')
                  : tt('stayLink.err.generic', 'Não foi possível enviar. Tente de novo em um momento.')
        toast.error(msg)
        if (json.url && (await copy(json.url))) toast(tt('stayLink.copiedInstead', 'Link copiado para envio manual.'))
        return
      }
      if (channel === 'copy') {
        const ok = await copy(json.url)
        if (ok) toast.success(tt('stayLink.copied', 'Link do portal copiado.'))
        else toast(json.url, { duration: 8000 })
      } else if (json.demo) {
        await copy(json.url)
        toast.success(tt('stayLink.demo', 'Envio registrado · modo demonstração. Conecte em Integrações. Link copiado.'), { duration: 6000 })
      } else {
        toast.success(
          json.channel === 'email'
            ? tt('stayLink.sentEmail', 'Link enviado por e-mail.')
            : tt('stayLink.sentWhatsapp', 'Link enviado por WhatsApp.'),
        )
      }
      onSent?.(json)
    } catch {
      toast.error(tt('stayLink.err.generic', 'Não foi possível enviar. Tente de novo em um momento.'))
    } finally {
      setBusy(null)
    }
  }

  const btn = size === 'sm' ? '!py-1.5 !px-3 !text-xs' : '!py-2 !text-sm'
  const icon = size === 'sm' ? 13 : 14

  return (
    <div className={cn('flex flex-wrap gap-1.5', className)}>
      <button
        type="button"
        className={cn('cc-btn-secondary', btn)}
        disabled={!!busy || !hasPhone}
        onClick={() => send('whatsapp')}
        title={!hasPhone ? tt('stayLink.err.phone', 'Hóspede sem telefone cadastrado.') : undefined}
      >
        {busy === 'whatsapp' ? <Loader2 size={icon} strokeWidth={1.5} className="animate-spin" /> : <MessageCircle size={icon} strokeWidth={1.5} />}
        WhatsApp
      </button>
      <button
        type="button"
        className={cn('cc-btn-ghost', btn)}
        disabled={!!busy || !hasEmail}
        onClick={() => send('email')}
        title={!hasEmail ? tt('stayLink.err.email', 'Hóspede sem e-mail cadastrado.') : undefined}
      >
        {busy === 'email' ? <Loader2 size={icon} strokeWidth={1.5} className="animate-spin" /> : <Mail size={icon} strokeWidth={1.5} />}
        {tt('stayLink.email', 'E-mail')}
      </button>
      <button type="button" className={cn('cc-btn-ghost', btn)} disabled={!!busy} onClick={() => send('copy')}>
        {busy === 'copy' ? <Loader2 size={icon} strokeWidth={1.5} className="animate-spin" /> : <Link2 size={icon} strokeWidth={1.5} />}
        {tt('stayLink.copy', 'Copiar link')}
      </button>
    </div>
  )
}
