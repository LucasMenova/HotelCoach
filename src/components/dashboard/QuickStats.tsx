'use client'

import Link from 'next/link'
import { cn } from '@/lib/utils'
import { CountUp } from '@/components/fx/Motion'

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

// QuickStats — linha de KPIs em vidro. Valores numéricos contam até o
// número quando entram na tela (<CountUp>); strings já formatadas passam
// direto.
export function QuickStats({ stats, className }: QuickStatsProps) {
  return (
    <div className={cn('grid grid-cols-2 sm:grid-cols-4 gap-3', className)}>
      {stats.map((stat, i) => {
        const content = (
          <>
            {stat.icon && (
              <span className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-full bg-bone-100 text-ink-400">
                {stat.icon}
              </span>
            )}
            <p className={cn(
              'font-display text-[28px] leading-none tracking-[-0.02em] tabular-nums',
              stat.color === 'green' ? 'text-sage-600' :
              stat.color === 'yellow' ? 'text-status-attention' :
              stat.color === 'red' ? 'text-status-alert' :
              'text-ink-700'
            )}>
              {typeof stat.value === 'number' ? <CountUp value={stat.value} /> : stat.value}
            </p>
            <p className="text-xs text-ink-500 mt-2 font-medium">{stat.label}</p>
            {stat.sublabel && (
              <p className="mono-label mt-1 !text-[10.5px]">{stat.sublabel}</p>
            )}
          </>
        )

        if (stat.href) {
          return (
            <Link key={i} href={stat.href} className="card-luxury p-4 block hover:border-sage-300/60">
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
