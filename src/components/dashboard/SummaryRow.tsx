// SummaryRow — linha compacta para agenda do dia, entregas, financeiro,
// bem-estar. Cada linha navega para o próprio detalhe. Hover acende uma
// tinta de vidro e desliza o chevron.
//
// Layout: [ícone] título/descrição · badge opcional · chevron.
// O pai usa space-y-1 para empilhar sem bordas internas.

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
      className="group flex items-center gap-4 p-4 rounded-[18px] transition-colors duration-mh-fast ease-mh hover:bg-[var(--glass-tint)]"
    >
      <span className="w-10 h-10 rounded-full bg-bone-100 border border-bone-200 flex items-center justify-center shrink-0 transition-colors duration-mh-fast ease-mh group-hover:border-sage-300/60">
        <Icon size={16} strokeWidth={1.5} className="text-ink-500" />
      </span>

      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="text-[14px] font-medium text-ink-700">{title}</span>
          {badge ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-500">
              <StatusDot tone={badge.tone} size="sm" />
              {badge.label}
            </span>
          ) : null}
        </span>
        <span className="block text-[12.5px] text-ink-400 mt-0.5 truncate">
          {description}
        </span>
      </span>

      <ChevronRight
        size={14}
        strokeWidth={1.5}
        className="text-ink-300 shrink-0 transition duration-mh-fast ease-mh group-hover:text-ink-500 group-hover:translate-x-0.5"
      />
    </Link>
  )
}
