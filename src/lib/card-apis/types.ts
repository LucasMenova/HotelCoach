import type { CardGame } from '@/lib/card-data'

export interface CardPricing {
  cardmarket?: { trend: number; low?: number; avg?: number; currency: 'EUR' }
  tcgplayer?: { market: number; low?: number; mid?: number; currency: 'USD' }
}

export interface CardSearchResult {
  id: string
  name: string
  game: CardGame
  set: string
  setCode: string
  number: string
  rarity: string
  imageUrl: string
  type?: string
  prices: CardPricing
  attributes?: Record<string, string>
  sourceUrl?: string
}
