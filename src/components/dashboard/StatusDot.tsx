// Small colored dot — compact status indicator for inline use (hero row,
// summary row badges, audit timeline, etc).
//
// 8px default with a 3px soft shadow ring, mapped from the 4 semantic
// tones. Brand v2 palette: sage / clay-400 / clay-500 / bone.

import clsx from 'clsx'

type StatusTone = 'ready' | 'attention' | 'alert' | 'neutral'

interface Props {
  tone: StatusTone
  size?: 'sm' | 'md'
  'aria-label'?: string
  className?: string
}

const TONE_CLASS: Record<StatusTone, string> = {
  ready: 'bg-sage-500 shadow-[0_0_0_3px_rgba(31, 92, 94,0.14)]',
  attention: 'bg-clay-300 shadow-[0_0_0_3px_rgba(217, 98, 28,0.18)]',
  alert: 'bg-clay-500 shadow-[0_0_0_3px_rgba(176,107,67,0.22)]',
  neutral: 'bg-bone-300 shadow-[0_0_0_3px_rgba(217,206,184,0.30)]',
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
