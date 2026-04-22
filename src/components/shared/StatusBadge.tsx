import { cn, getStatusLabel, getStatusColor, getPriorityLabel, getPriorityColor } from '@/lib/utils'

// Thin wrapper that pulls classes from utils.ts (which now resolves to
// v2 semantic status tokens: status-ready-*, status-attention-*, etc).
// Sprint 2 kept this file shape — color logic moved to tokens without
// changing the component API, so all 50+ callers keep working.

interface StatusBadgeProps {
  status: string
  type?: 'status' | 'priority'
  size?: 'sm' | 'md'
  className?: string
}

export function StatusBadge({ status, type = 'status', size = 'sm', className }: StatusBadgeProps) {
  const label = type === 'priority' ? getPriorityLabel(status) : getStatusLabel(status)
  const color = type === 'priority' ? getPriorityColor(status) : getStatusColor(status)

  return (
    <span
      className={cn(
        'inline-flex items-center font-medium rounded-full border',
        'transition duration-cc-fast ease-cc-out',
        size === 'sm' ? 'text-[10.5px] px-2.5 py-0.5' : 'text-xs px-3 py-1',
        color,
        className,
      )}
    >
      {label}
    </span>
  )
}

interface SemaphoreDotProps {
  status: 'green' | 'yellow' | 'red'
  size?: 'sm' | 'md' | 'lg'
}

// Traffic-light dot — brand book keeps true traffic-light hues because
// red/yellow/green are universal affordances. The CSS classes in
// globals.css handle the pulse animation for red.
export function SemaphoreDot({ status, size = 'md' }: SemaphoreDotProps) {
  const sizes = { sm: 'w-2 h-2', md: 'w-3 h-3', lg: 'w-4 h-4' }
  const classes = {
    green: 'status-dot-green',
    yellow: 'status-dot-yellow',
    red: 'status-dot-red',
  }

  return <span className={cn('rounded-full flex-shrink-0 block', sizes[size], classes[status])} />
}
