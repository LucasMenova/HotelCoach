// Lightweight info tooltip. Renders a small (i) icon; hover/focus shows
// a card with the provided explanation. Pure CSS (group-hover) — no JS,
// safe inside server components.
//
// Usage:
//   <span className="cc-kicker">DAU <InfoTip text="Daily Active Users..." /></span>
//
// `align` controls which edge of the icon the tooltip hangs from.
// Default "left" = tooltip flows to the right (safe near the left margin).

import { Info } from 'lucide-react'
import clsx from 'clsx'

export function InfoTip({
  text,
  align = 'left',
  className,
  size = 11,
}: {
  text: React.ReactNode
  align?: 'left' | 'right' | 'center'
  className?: string
  size?: number
}) {
  const alignClass =
    align === 'right'
      ? 'right-0'
      : align === 'center'
      ? 'left-1/2 -translate-x-1/2'
      : 'left-0'

  return (
    <span
      className={clsx(
        'relative inline-flex items-center align-middle ml-1 group',
        className,
      )}
      tabIndex={0}
    >
      <Info
        size={size}
        strokeWidth={1.5}
        className="text-bone-400 group-hover:text-ink-500 group-focus:text-ink-500 transition cursor-help"
        aria-hidden
      />
      <span
        role="tooltip"
        className={clsx(
          'pointer-events-none absolute top-full mt-2 z-50 w-72',
          'text-[11.5px] font-sans leading-relaxed text-ink-500 normal-case tracking-normal',
          'bg-white border border-cc-border rounded-cc-md shadow-cc-sm p-3',
          'opacity-0 group-hover:opacity-100 group-focus:opacity-100 transition duration-cc-fast',
          alignClass,
        )}
      >
        {text}
      </span>
    </span>
  )
}
