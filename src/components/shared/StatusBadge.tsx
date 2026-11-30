import { cn, getStatusLabel, getStatusColor, getPriorityLabel, getPriorityColor } from '@/lib/utils'

// StatusBadge — Mobius Hotel v3. Pílula de status com as classes de
// utils.ts (tokens semânticos status-ready-*, status-attention-*, …) e
// um brilho de vidro na borda superior. API inalterada.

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
        'inline-flex items-center font-medium rounded-full border tracking-[0.01em] whitespace-nowrap',
        'shadow-[inset_0_1px_0_var(--glass-highlight)]',
        'transition-colors duration-mh-fast ease-mh',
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

// Ponto de semáforo — mantém verde/amarelo/vermelho de status (affordance
// universal) com halo luminoso. O pulso do vermelho mora em globals.css.
export function SemaphoreDot({ status, size = 'md' }: SemaphoreDotProps) {
  const sizes = { sm: 'w-2 h-2', md: 'w-3 h-3', lg: 'w-4 h-4' }
  const classes = {
    green: 'status-dot-green',
    yellow: 'status-dot-yellow',
    red: 'status-dot-red',
  }

  return <span className={cn('rounded-full flex-shrink-0 block', sizes[size], classes[status])} />
}
