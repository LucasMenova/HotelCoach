import type { CardGame } from '@/lib/card-data'
import type { CardSearchResult } from './types'
import { searchPokemon } from './pokemon'
import { searchMagic } from './scryfall'
import { searchYugioh } from './ygoprodeck'
import { searchOnePiece } from './optcg'
import { searchLorcana } from './lorcana'
import { searchDigimon } from './digimon'

export type { CardSearchResult, CardPricing } from './types'

const GAME_SEARCH: Partial<Record<CardGame, (q: string) => Promise<CardSearchResult[]>>> = {
  pokemon: searchPokemon,
  magic: searchMagic,
  yugioh: searchYugioh,
  one_piece: searchOnePiece,
  lorcana: searchLorcana,
  digimon: searchDigimon,
}

export async function searchCard(game: CardGame, query: string): Promise<CardSearchResult[]> {
  const searcher = GAME_SEARCH[game]
  if (!searcher) return []
  try {
    return await searcher(query)
  } catch (err) {
    console.error(`Card search failed for ${game}:`, err)
    return []
  }
}

export async function searchAllGames(query: string): Promise<CardSearchResult[]> {
  const searches = Object.entries(GAME_SEARCH).map(async ([game, searcher]) => {
    try {
      const results = await searcher!(query)
      return results.slice(0, 3)
    } catch {
      return []
    }
  })
  const results = await Promise.allSettled(searches)
  return results
    .filter((r): r is PromiseFulfilledResult<CardSearchResult[]> => r.status === 'fulfilled')
    .flatMap(r => r.value)
    .sort((a, b) => {
      const priceA = a.prices.tcgplayer?.market || a.prices.cardmarket?.trend || 0
      const priceB = b.prices.tcgplayer?.market || b.prices.cardmarket?.trend || 0
      return priceB - priceA
    })
}

export function hasApiSupport(game: CardGame): boolean {
  return game in GAME_SEARCH
}

export const SUPPORTED_GAMES = Object.keys(GAME_SEARCH) as CardGame[]
