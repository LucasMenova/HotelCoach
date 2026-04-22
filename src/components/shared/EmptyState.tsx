import { cn } from '@/lib/utils'
import { ReactNode } from 'react'

// Empty state — brand book §1 calls for calm, editorial copy ("Nada
// requer você", "A casa está em silêncio"). The shape here is the
// minimum container; page-level copy should lean into Fraunces italic
// via the title prop.

interface EmptyStateProps {
  icon?: ReactNode
  title: string
  description?: string
  action?: ReactNode
  className?: string
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center py-16 px-4 text-center',
        className,
      )}
    >
      {icon ? (
        <div className="w-16 h-16 bg-bone-100 border border-bone-200 rounded-full flex items-center justify-center text-ink-300 mb-5">
          {icon}
        </div>
      ) : null}
      <h3 className="font-display italic text-[20px] text-ink-600 mb-1.5 leading-snug">{title}</h3>
      {description ? (
        <p className="text-[13px] text-cc-text-muted max-w-sm leading-relaxed">{description}</p>
      ) : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  )
}
