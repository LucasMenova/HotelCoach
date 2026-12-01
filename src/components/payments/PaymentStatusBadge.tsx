'use client'

/**
 * PaymentStatusBadge — pílula de status de cobrança (tokens status-*).
 * Com `simulated`, acrescenta o selo "demonstração".
 */
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { PAYMENT_STATUS_LABEL, type PaymentStatus } from '@/lib/integrations/payments/types'

const TONE: Record<PaymentStatus, string> = {
  pending: 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  authorized: 'bg-status-progress-soft text-status-progress-text border-status-progress-border',
  paid: 'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  partially_refunded: 'bg-status-progress-soft text-status-progress-text border-status-progress-border',
  refunded: 'bg-bone-100 text-ink-500 border-bone-300',
  failed: 'bg-status-alert-soft text-status-alert-text border-status-alert-border',
  expired: 'bg-bone-100 text-ink-400 border-bone-300',
  cancelled: 'bg-bone-100 text-ink-400 border-bone-300',
}

const DOT: Record<PaymentStatus, string> = {
  pending: 'bg-status-attention-dot',
  authorized: 'bg-status-progress-dot',
  paid: 'bg-status-ready-dot',
  partially_refunded: 'bg-status-progress-dot',
  refunded: 'bg-ink-300',
  failed: 'bg-status-alert-dot',
  expired: 'bg-ink-200',
  cancelled: 'bg-ink-200',
}

export function PaymentStatusBadge({
  status,
  simulated = false,
  size = 'sm',
  className,
}: {
  status: PaymentStatus | string
  simulated?: boolean
  size?: 'sm' | 'md'
  className?: string
}) {
  const { tt } = useTheme()
  const s = (status in TONE ? status : 'pending') as PaymentStatus
  const label = tt(`payments.status.${s}`, PAYMENT_STATUS_LABEL[s] ?? String(status))
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap tracking-[0.01em]',
          'shadow-[inset_0_1px_0_var(--glass-highlight)] transition-colors duration-mh-fast ease-mh',
          size === 'sm' ? 'text-[10.5px] px-2.5 py-0.5' : 'text-xs px-3 py-1',
          TONE[s],
        )}
      >
        <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', DOT[s], s === 'pending' && 'animate-pulse')} />
        {label}
      </span>
      {simulated ? (
        <span className="cc-badge-meta !text-[10px] whitespace-nowrap" title={tt('payments.simulated.hint', 'Cobrança de demonstração — nenhum valor real.')}>
          {tt('payments.simulated.short', 'demonstração')}
        </span>
      ) : null}
    </span>
  )
}

export default PaymentStatusBadge
