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

const iconColorMap: Record<string, string> = {
  // Sprint 7: icon tones match the flat Option A ramp — each icon uses
  // the darkest tone of its status family so it pulls equal weight
  // against the fill. Yellow stays outside the palette (goldenrod-brown
  // #8E6A30) because sage/ink/clay all wash out on the goldenrod fill.
  green: 'text-sage-600',
  yellow: 'text-[#8E6A30]',
  red: 'text-clay-500',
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
        'card-luxury border transition-all duration-200 hover:shadow-luxury-md',
        bgClass,
        className
      )}
    >
      <div className="p-4">
        <div className="flex items-start justify-between mb-3">
          <span className={cn('opacity-80', iconColorMap[area.status])}>
            {icon || <Home size={20} strokeWidth={1.5} />}
          </span>
          <SemaphoreDot status={area.status} size="md" />
        </div>
        <h3 className="font-medium text-ink-600 text-sm">{area.name}</h3>
        <p className="text-xs text-ink-500 mt-0.5">{area.summary}</p>
      </div>
    </div>
  )
}
