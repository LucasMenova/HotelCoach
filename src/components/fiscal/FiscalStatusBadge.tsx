'use client'

import { AlertCircle, CheckCircle2, Clock, Loader2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTheme } from '@/contexts/ThemeContext'
import { DISPLAY_STATUS_LABEL, type FiscalDisplayStatus } from '@/lib/integrations/fiscal/types'

const TONE: Record<FiscalDisplayStatus, string> = {
  draft: 'bg-bone-100 text-ink-500 border-cc-border',
  processing: 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  issued: 'bg-status-ready-soft text-status-ready-text border-status-ready-border',
  cancel_processing: 'bg-status-attention-soft text-status-attention-text border-status-attention-border',
  cancelled: 'bg-bone-100 text-ink-400 border-cc-border',
  error: 'bg-status-alert-soft text-status-alert-text border-status-alert-border',
}

function Icon({ status }: { status: FiscalDisplayStatus }) {
  const p = { size: 11, strokeWidth: 1.5 }
  if (status === 'issued') return <CheckCircle2 {...p} />
  if (status === 'error') return <AlertCircle {...p} />
  if (status === 'cancelled') return <X {...p} />
  if (status === 'processing' || status === 'cancel_processing') return <Loader2 {...p} className="animate-spin" />
  return <Clock {...p} />
}

export function FiscalStatusBadge({ status, className }: { status: FiscalDisplayStatus; className?: string }) {
  const { tt } = useTheme()
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px]',
        TONE[status] ?? TONE.draft,
        className,
      )}
    >
      <Icon status={status} />
      {tt(`fiscal.status.${status}`, DISPLAY_STATUS_LABEL[status] ?? status)}
    </span>
  )
}

export function FnrhStatusBadge({ status }: { status: string }) {
  const { tt } = useTheme()
  const map: Record<string, { label: string; tone: string }> = {
    incomplete: { label: 'Incompleta', tone: 'bg-status-attention-soft text-status-attention-text border-status-attention-border' },
    ready: { label: 'Pronta', tone: 'bg-bone-100 text-ink-600 border-cc-border' },
    sent: { label: 'Enviada', tone: 'bg-status-ready-soft text-status-ready-text border-status-ready-border' },
    checked_in: { label: 'Check-in informado', tone: 'bg-status-ready-soft text-status-ready-text border-status-ready-border' },
    checked_out: { label: 'Check-out informado', tone: 'bg-status-ready-soft text-status-ready-text border-status-ready-border' },
    error: { label: 'Erro no envio', tone: 'bg-status-alert-soft text-status-alert-text border-status-alert-border' },
    cancelled: { label: 'Cancelada', tone: 'bg-bone-100 text-ink-400 border-cc-border' },
  }
  const cfg = map[status] ?? map.ready
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px]', cfg.tone)}>
      {tt(`fiscal.fnrh.status.${status}`, cfg.label)}
    </span>
  )
}
