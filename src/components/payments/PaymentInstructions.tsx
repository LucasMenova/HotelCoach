'use client'

/**
 * Bloco de instruções de uma cobrança: QR + copia e cola (Pix), link de
 * checkout (cartão/link) e boleto. Em modo demonstração, mostra o aviso
 * "conecte em Integrações" e o selo SIMULADO sobre o QR.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Check, Copy, ExternalLink, FileText, Link2, MessageCircle, Plug, QrCode } from 'lucide-react'
import toast from 'react-hot-toast'
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { formatBRL, isOpenStatus, type PaymentSnapshot } from '@/lib/integrations/payments/types'

function useCountdown(iso: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!iso) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [iso])
  if (!iso) return null
  const ms = new Date(iso).getTime() - now
  if (!Number.isFinite(ms)) return null
  if (ms <= 0) return 'expirado'
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}min` : `${m}:${String(s).padStart(2, '0')}`
}

function absoluteUrl(url: string): string {
  if (/^https?:\/\//.test(url)) return url
  if (typeof window === 'undefined') return url
  return `${window.location.origin}${url.startsWith('/') ? '' : '/'}${url}`
}

export function CopyField({ value, label, mono = true }: { value: string; label: string; mono?: boolean }) {
  const { tt } = useTheme()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      toast.success(tt('payments.copied', 'Copiado.'))
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.error(tt('payments.copyFail', 'Não foi possível copiar.'))
    }
  }
  return (
    <div className="space-y-1.5">
      <p className="mono-label">{label}</p>
      <div className="flex items-stretch gap-2">
        <div
          className={cn(
            'flex-1 min-w-0 rounded-[14px] border border-bone-200 bg-[var(--glass-tint)] px-3 py-2.5 text-[12px] text-ink-600 break-all max-h-24 overflow-y-auto select-all',
            mono && 'font-mono',
          )}
        >
          {value}
        </div>
        <button type="button" onClick={copy} className="cc-btn-secondary !py-2 !px-3 !text-xs shrink-0" aria-label={label}>
          {copied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
          {copied ? tt('payments.copiedShort', 'Copiado') : tt('payments.copy', 'Copiar')}
        </button>
      </div>
    </div>
  )
}

export function SimulatedBanner({ className }: { className?: string }) {
  const { tt } = useTheme()
  return (
    <div
      role="note"
      className={cn(
        'flex items-start gap-3 rounded-[14px] border border-status-attention-border bg-status-attention-soft px-4 py-3 text-[13px] text-status-attention-text',
        className,
      )}
    >
      <Plug size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" />
      <p className="leading-relaxed">
        {tt('payments.simulated.banner', 'Modo demonstração — nenhum valor será cobrado.')}{' '}
        <Link href="/manager/integrations" className="underline underline-offset-2 hover:opacity-80">
          {tt('payments.simulated.connect', 'Conecte em Integrações')}
        </Link>
        .
      </p>
    </div>
  )
}

export function PaymentInstructions({ payment, guestPhone }: { payment: PaymentSnapshot; guestPhone?: string | null }) {
  const { tt } = useTheme()
  const countdown = useCountdown(isOpenStatus(payment.status) ? payment.pix?.expiresAt ?? payment.expiresAt : null)
  const open = isOpenStatus(payment.status)
  const link = payment.checkoutUrl ? absoluteUrl(payment.checkoutUrl) : null

  const shareText = [
    `${tt('payments.share.greeting', 'Olá')}${payment.customerName ? ` ${payment.customerName.split(' ')[0]}` : ''},`,
    `${tt('payments.share.body', 'segue a cobrança de')} ${formatBRL(payment.amount)}${payment.description ? ` (${payment.description})` : ''}.`,
    payment.pix ? `Pix copia e cola: ${payment.pix.copyPaste}` : '',
    link ? `${tt('payments.share.link', 'Link para pagar')}: ${link}` : '',
    payment.boletoLine ? `${tt('payments.share.boleto', 'Linha digitável')}: ${payment.boletoLine}` : '',
  ]
    .filter(Boolean)
    .join('\n')
  const phone = (guestPhone ?? '').replace(/\D/g, '')
  const waHref = `https://wa.me/${phone}?text=${encodeURIComponent(shareText)}`

  return (
    <div className="space-y-4">
      {payment.simulated ? <SimulatedBanner /> : null}

      {payment.pix ? (
        <div className="grid gap-4 sm:grid-cols-[176px_1fr] items-start">
          <div className="relative mx-auto sm:mx-0 h-44 w-44 rounded-[18px] bg-white p-2 shadow-[inset_0_0_0_1px_rgba(14,42,51,0.08)]">
            {payment.pix.qrCodeBase64 ? (
              <img
                src={`data:image/png;base64,${payment.pix.qrCodeBase64}`}
                alt={tt('payments.pix.qrAlt', 'QR Code Pix')}
                className={cn('h-full w-full object-contain', !open && 'opacity-30')}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-ink-300">
                <QrCode size={40} strokeWidth={1.5} />
              </div>
            )}
            {payment.simulated ? (
              <span className="absolute inset-x-6 top-1/2 -translate-y-1/2 rounded-full bg-ink-700 py-1 text-center font-mono text-[10px] tracking-[0.18em] text-bone-50">
                SIMULADO
              </span>
            ) : null}
          </div>
          <div className="space-y-3 min-w-0">
            <CopyField value={payment.pix.copyPaste} label={tt('payments.pix.copyPaste', 'Pix copia e cola')} />
            {countdown ? (
              <p className="mono-label">
                {tt('payments.expiresIn', 'expira em')} · <span className="tabular-nums">{countdown}</span>
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {link && !payment.boletoLine ? (
        <div className="space-y-2">
          <CopyField value={link} label={payment.authorizeOnly ? tt('payments.link.deposit', 'Link da caução') : tt('payments.link.label', 'Link de pagamento')} mono={false} />
          <a href={link} target="_blank" rel="noreferrer" className="cc-btn-ghost !py-1.5 !text-xs inline-flex">
            <ExternalLink size={13} strokeWidth={1.5} />
            {tt('payments.link.open', 'Abrir link')}
          </a>
        </div>
      ) : null}

      {payment.boletoLine || payment.boletoUrl ? (
        <div className="space-y-2">
          {payment.boletoLine ? <CopyField value={payment.boletoLine} label={tt('payments.boleto.line', 'Linha digitável')} /> : null}
          {payment.boletoUrl ? (
            <a href={absoluteUrl(payment.boletoUrl)} target="_blank" rel="noreferrer" className="cc-btn-ghost !py-1.5 !text-xs inline-flex">
              <FileText size={13} strokeWidth={1.5} />
              {tt('payments.boleto.open', 'Abrir boleto')}
            </a>
          ) : null}
        </div>
      ) : null}

      {open && (payment.pix || link || payment.boletoLine) ? (
        <a href={waHref} target="_blank" rel="noreferrer" className="cc-btn-secondary !py-2 !text-xs inline-flex">
          <MessageCircle size={14} strokeWidth={1.5} />
          {tt('payments.share.whatsapp', 'Enviar por WhatsApp')}
        </a>
      ) : null}

      {!payment.pix && !link && !payment.boletoLine && open ? (
        <p className="text-sm text-ink-400 flex items-center gap-2">
          <Link2 size={14} strokeWidth={1.5} />
          {tt('payments.waitingProvider', 'Aguardando o provedor gerar a cobrança.')}
        </p>
      ) : null}
    </div>
  )
}
