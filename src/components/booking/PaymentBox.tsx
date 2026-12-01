'use client'

/**
 * Pagamento pendente da reserva: QR Code e copia-e-cola do Pix, ou link do
 * checkout do cartão. Modo demonstração (hotel sem provedor) é rotulado —
 * nada é cobrado e o hotel confirma manualmente.
 */
import { useEffect, useState } from 'react'
import { Check, Copy, CreditCard, ExternalLink, Loader2, QrCode, RefreshCw } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { formatBRL, formatDateTime } from '@/lib/booking/format'
import type { BookingCharge, BookingView } from '@/lib/booking/types'

export function PaymentBox({
  booking,
  charge,
  onPay,
  paying,
  onRefresh,
  refreshing,
}: {
  booking: BookingView
  charge: BookingCharge | null
  onPay: (method: 'pix' | 'card') => void
  paying: boolean
  onRefresh: () => void
  refreshing: boolean
}) {
  const { tt, language } = useTheme()
  const [copied, setCopied] = useState(false)
  const [left, setLeft] = useState<number | null>(null)
  const due = Math.max(0, booking.payment.amount_due_now - booking.payment.amount_paid)

  useEffect(() => {
    if (!booking.payment.deadline) return
    const tick = () => setLeft(new Date(booking.payment.deadline!).getTime() - Date.now())
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [booking.payment.deadline])

  const copy = async () => {
    if (!charge?.pix_copy_paste) return
    try {
      await navigator.clipboard.writeText(charge.pix_copy_paste)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      /* sem clipboard */
    }
  }

  const mm = left != null ? Math.max(0, Math.floor(left / 60000)) : null
  const ss = left != null ? Math.max(0, Math.floor((left % 60000) / 1000)) : null

  return (
    <section className="glass-strong liquid-edge rounded-[28px] p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="kicker mb-1">{tt('book.pay.kicker', 'Pagamento')}</p>
          <h2 className="font-display text-[28px] leading-tight text-ink-700">
            {tt('book.pay.title', 'Falta pagar {v}.').replace('{v}', formatBRL(due))}
          </h2>
          <p className="mt-1 text-sm text-ink-400">
            {booking.payment.option === 'deposit'
              ? tt('book.pay.deposit', 'Sinal para confirmar · saldo de {v} no check-in').replace(
                  '{v}',
                  formatBRL(Math.max(0, booking.quote.totals.total - booking.payment.amount_due_now)),
                )
              : tt('book.pay.full', 'Valor total da reserva')}
          </p>
        </div>
        {mm != null && (
          <span className="rounded-full bg-bone-100 px-3 py-1 font-mono text-[11px] text-ink-500 dark:bg-bone-100/10" role="timer">
            {left! > 0
              ? tt('book.pay.left', 'prazo · {t}').replace('{t}', `${mm}:${String(ss).padStart(2, '0')}`)
              : tt('book.pay.expired', 'prazo encerrado')}
          </span>
        )}
      </div>

      {charge?.simulated && (
        <p className="mt-4 rounded-[14px] bg-status-attention-soft px-4 py-2.5 text-[13px] text-status-attention-text">
          {tt('book.pay.simulated', 'Modo demonstração: o hotel ainda não conectou um meio de pagamento. Nada será cobrado; o hotel confirma a reserva manualmente.')}
        </p>
      )}

      {charge && charge.method === 'pix' && charge.pix_copy_paste ? (
        <div className="mt-5 grid gap-5 sm:grid-cols-[180px_1fr] sm:items-center">
          {charge.pix_qr_base64 ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`data:image/png;base64,${charge.pix_qr_base64}`}
              alt={tt('book.pay.qr', 'QR Code Pix')}
              width={180}
              height={180}
              className="mx-auto rounded-[16px] bg-white p-2"
            />
          ) : (
            <span className="mx-auto flex h-[180px] w-[180px] items-center justify-center rounded-[16px] bg-bone-100 text-ink-300">
              <QrCode size={48} strokeWidth={1.5} />
            </span>
          )}
          <div className="min-w-0 space-y-3">
            <p className="text-sm text-ink-500">{tt('book.pay.pixHow', 'Abra o app do seu banco, escolha Pix e leia o QR Code ou cole o código.')}</p>
            <p className="break-all rounded-[14px] bg-bone-100 p-3 font-mono text-[11px] leading-relaxed text-ink-600 dark:bg-bone-100/5">
              {charge.pix_copy_paste}
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={copy} className="cc-btn-primary !text-sm">
                {copied ? <Check size={15} strokeWidth={1.5} /> : <Copy size={15} strokeWidth={1.5} />}
                {copied ? tt('book.pay.copied', 'Código copiado') : tt('book.pay.copy', 'Copiar código Pix')}
              </button>
              <button type="button" onClick={onRefresh} disabled={refreshing} className="cc-btn-secondary !text-sm">
                {refreshing ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <RefreshCw size={15} strokeWidth={1.5} />}
                {tt('book.pay.check', 'Já paguei')}
              </button>
            </div>
            {charge.expires_at && (
              <p className="mono-label">{tt('book.pay.pixValid', 'Pix válido até {d}').replace('{d}', formatDateTime(charge.expires_at, language))}</p>
            )}
          </div>
        </div>
      ) : charge && charge.checkout_url ? (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <a href={charge.checkout_url} target="_blank" rel="noopener noreferrer" className="cc-btn-primary h-12 !px-6 !text-[15px]">
            <CreditCard size={16} strokeWidth={1.5} />
            {tt('book.pay.card', 'Pagar com cartão')}
            <ExternalLink size={14} strokeWidth={1.5} />
          </a>
          <button type="button" onClick={onRefresh} disabled={refreshing} className="cc-btn-secondary">
            {refreshing ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <RefreshCw size={15} strokeWidth={1.5} />}
            {tt('book.pay.check', 'Já paguei')}
          </button>
        </div>
      ) : booking.can_pay ? (
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" onClick={() => onPay('pix')} disabled={paying} className="cc-btn-primary">
            {paying ? <Loader2 size={15} strokeWidth={1.5} className="animate-spin" /> : <QrCode size={15} strokeWidth={1.5} />}
            {tt('book.pay.newPix', 'Gerar Pix')}
          </button>
          <button type="button" onClick={() => onPay('card')} disabled={paying} className="cc-btn-secondary">
            <CreditCard size={15} strokeWidth={1.5} />
            {tt('book.pay.newCard', 'Pagar com cartão')}
          </button>
        </div>
      ) : (
        <p className="mt-5 text-sm text-ink-400">{tt('book.pay.waiting', 'Aguardando a confirmação do pagamento.')}</p>
      )}
      <p className="mt-5 text-[12px] text-ink-400">
        {tt('book.pay.release', 'Sem pagamento até o prazo, os quartos são liberados automaticamente.')}
      </p>
    </section>
  )
}
