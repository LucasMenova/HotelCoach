// SummaryRow — compact one-line entry for "today's schedule", deliveries,
// financial, wellness. Collapses what used to be full sections on the
// owner home into single scannable rows. Everything is clickable — each
// row navigates to its own detail page.
//
// Layout: [icon] title/description stacked · optional badge · chevron.
// Parent uses space-y-1 so rows stack cleanly without internal borders.

import Link from 'next/link'
import { ChevronRight, type LucideIcon } from 'lucide-react'
import { StatusDot, type StatusTone } from './StatusDot'

interface Props {
  icon: LucideIcon
  title: string
  description: string
  href: string
  badge?: { tone: StatusTone; label: string }
}

export function SummaryRow({ icon: Icon, title, description, href, badge }: Props) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-4 p-4 rounded-cc-md hover:bg-bone-50 transition-colors"
    >
      <span className="w-10 h-10 rounded-cc-sm bg-bone-100 flex items-center justify-center shrink-0 group-hover:bg-bone-200 transition-colors">
        <Icon size={16} strokeWidth={1.5} className="text-ink-500" />
      </span>

      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="text-[14px] font-medium text-ink-600">{title}</span>
          {badge ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-500">
              <StatusDot tone={badge.tone} size="sm" />
              {badge.label}
            </span>
          ) : null}
        </span>
        <span className="block text-[12.5px] text-cc-text-muted mt-0.5 truncate">
          {description}
        </span>
      </span>

      <ChevronRight
        size={14}
        strokeWidth={1.5}
        className="text-bone-400 shrink-0 group-hover:text-ink-400 transition-colors"
      />
    </Link>
  )
}
