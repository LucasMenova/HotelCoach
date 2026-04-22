import Link from 'next/link'
import { cn } from '@/lib/utils'

interface Stat {
  label: string
  value: string | number
  sublabel?: string
  color?: 'default' | 'green' | 'yellow' | 'red'
  icon?: React.ReactNode
  href?: string
}

interface QuickStatsProps {
  stats: Stat[]
  className?: string
}

export function QuickStats({ stats, className }: QuickStatsProps) {
  return (
    <div className={cn('grid grid-cols-2 sm:grid-cols-4 gap-3', className)}>
      {stats.map((stat, i) => {
        const content = (
          <>
            {stat.icon && <span className="text-ink-400 mb-2 block">{stat.icon}</span>}
            <p className={cn(
              'font-display text-2xl font-medium',
              stat.color === 'green' ? 'text-sage-600' :
              stat.color === 'yellow' ? 'text-status-attention' :
              stat.color === 'red' ? 'text-status-alert' :
              'text-ink-700'
            )}>
              {stat.value}
            </p>
            <p className="text-xs text-ink-500 mt-0.5 font-medium">{stat.label}</p>
            {stat.sublabel && (
              <p className="text-xs text-ink-400 mt-0.5">{stat.sublabel}</p>
            )}
          </>
        )

        if (stat.href) {
          return (
            <Link key={i} href={stat.href} className="card-luxury p-4 hover:shadow-luxury-md transition-shadow">
              {content}
            </Link>
          )
        }

        return (
          <div key={i} className="card-luxury p-4">
            {content}
          </div>
        )
      })}
    </div>
  )
}
