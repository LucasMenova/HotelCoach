'use client'

import {
  Home,
  ChefHat,
  Waves,
  Car,
  Bed,
  Sparkles,
  Flower2,
  Shield,
  Dumbbell,
  Trees,
  Wrench,
  UtensilsCrossed,
  Package,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { SemaphoreDot } from '@/components/shared/StatusBadge'
import type { SemaphoreArea } from '@/lib/types'

// Map of `area.icon` string keys → Lucide React components.
// Keep this list aligned with whatever mock-data.ts + the CMS uses.
// Missing keys render the raw string (visible regression), so when a
// new area ships, add its icon here first.
const iconMap: Record<string, React.ReactNode> = {
  home: <Home size={20} strokeWidth={1.5} />,
  chefHat: <ChefHat size={20} strokeWidth={1.5} />,
  waves: <Waves size={20} strokeWidth={1.5} />,
  car: <Car size={20} strokeWidth={1.5} />,
  bed: <Bed size={20} strokeWidth={1.5} />,
  sparkles: <Sparkles size={20} strokeWidth={1.5} />,
  flower: <Flower2 size={20} strokeWidth={1.5} />,
  shield: <Shield size={20} strokeWidth={1.5} />,
  dumbbell: <Dumbbell size={20} strokeWidth={1.5} />,
  trees: <Trees size={20} strokeWidth={1.5} />,
  wrench: <Wrench size={20} strokeWidth={1.5} />,
  utensils: <UtensilsCrossed size={20} strokeWidth={1.5} />,
  package: <Package size={20} strokeWidth={1.5} />,
}

// Ícone no tom mais escuro da família de status, sobre o vidro tingido
// (semaphore-*). Todos remapeiam no modo escuro.
const iconColorMap: Record<string, string> = {
  green: 'text-sage-600',
  yellow: 'text-status-attention-text',
  red: 'text-status-alert-text',
}

interface SemaphoreCardProps {
  area: SemaphoreArea
  className?: string
}

export function SemaphoreCard({ area, className }: SemaphoreCardProps) {
  const bgClass = {
    green: 'semaphore-green',
    yellow: 'semaphore-yellow',
    red: 'semaphore-red',
  }[area.status]

  const icon = iconMap[area.icon]

  return (
    <div
      className={cn(
        'card-luxury border',
        bgClass,
        className
      )}
    >
      <div className="p-4">
        <div className="flex items-start justify-between mb-4">
          <span className={cn('inline-flex h-9 w-9 items-center justify-center rounded-full bg-bone-100', iconColorMap[area.status])}>
            {icon || <Home size={18} strokeWidth={1.5} />}
          </span>
          <SemaphoreDot status={area.status} size="md" />
        </div>
        <h3 className="font-medium text-ink-700 text-sm">{area.name}</h3>
        <p className="text-xs text-ink-400 mt-1 leading-relaxed">{area.summary}</p>
      </div>
    </div>
  )
}
