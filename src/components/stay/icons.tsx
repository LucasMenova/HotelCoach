/**
 * Ícones do portal do hóspede e do catálogo de upsell.
 *
 * Mapa fechado (em vez de `import * as Icons`) para não carregar o pacote
 * inteiro do Lucide na página pública mobile. Nome desconhecido → Sparkles.
 */
import {
  AirVent, Baby, Bath, Bed, BedDouble, Bike, Cake, Car, ConciergeBell, Coffee, Crown, Droplets,
  Dumbbell, Flower2, Gift, Heart, Layers, Lightbulb, Map as MapIcon, Moon, Music, Plane, Plug, Shirt,
  ShowerHead, Sparkles, Sunrise, Sunset, Ticket, Tv, UtensilsCrossed, Wifi, Wine, Wrench,
  type LucideIcon,
} from 'lucide-react'

export const STAY_ICONS: Record<string, LucideIcon> = {
  AirVent, Baby, Bath, Bed, BedDouble, Bike, Cake, Car, ConciergeBell, Coffee, Crown, Droplets,
  Dumbbell, Flower2, Gift, Heart, Layers, Lightbulb, Map: MapIcon, Moon, Music, Plane, Plug, Shirt,
  ShowerHead, Sparkles, Sunrise, Sunset, Ticket, Tv, UtensilsCrossed, Wifi, Wine, Wrench,
}

/** Ícones oferecidos no formulário de oferta do gerente. */
export const OFFER_ICON_CHOICES = [
  'Sparkles', 'Sunrise', 'Sunset', 'Crown', 'Coffee', 'Car', 'Plane', 'Flower2', 'Heart', 'Gift',
  'Wine', 'Cake', 'UtensilsCrossed', 'Map', 'Ticket', 'Bike', 'Dumbbell', 'Music',
] as const

export function StayIcon({ name, size = 18, className }: { name: string | null | undefined; size?: number; className?: string }) {
  const Cmp = (name && STAY_ICONS[name]) || Sparkles
  return <Cmp size={size} strokeWidth={1.5} className={className} aria-hidden />
}
