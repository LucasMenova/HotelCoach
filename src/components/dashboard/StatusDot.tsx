// Ponto de status compacto (linha do hero, badges de SummaryRow, timeline
// de auditoria…). 8px com halo de 3px, quatro tons semânticos da paleta
// Möbius: verdigris (pronto) · ember (atenção) · brick (alerta) · marfim
// (neutro). No escuro o verdigris clareia pra manter leitura.

import clsx from 'clsx'

type StatusTone = 'ready' | 'attention' | 'alert' | 'neutral'

interface Props {
  tone: StatusTone
  size?: 'sm' | 'md'
  'aria-label'?: string
  className?: string
}

const TONE_CLASS: Record<StatusTone, string> = {
  ready: 'bg-mh-brand shadow-[0_0_0_3px_rgba(31,92,94,0.16)]',
  attention: 'bg-clay-400 shadow-[0_0_0_3px_rgba(217,98,28,0.18)]',
  alert: 'bg-mh-alert-critical shadow-[0_0_0_3px_rgba(178,58,72,0.2)]',
  neutral: 'bg-bone-300 shadow-[0_0_0_3px_rgba(210,196,168,0.3)]',
}

const SIZE_CLASS: Record<'sm' | 'md', string> = {
  sm: 'w-1.5 h-1.5',
  md: 'w-2 h-2',
}

export function StatusDot({ tone, size = 'md', className, ...rest }: Props) {
  return (
    <span
      className={clsx('inline-block rounded-full', SIZE_CLASS[size], TONE_CLASS[tone], className)}
      role={rest['aria-label'] ? 'img' : undefined}
      aria-label={rest['aria-label']}
    />
  )
}

export type { StatusTone }
