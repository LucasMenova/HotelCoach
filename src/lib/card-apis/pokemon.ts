import type { CardSearchResult } from './types'

export async function searchPokemon(query: string): Promise<CardSearchResult[]> {
  const encoded = encodeURIComponent(query)
  const res = await fetch(`https://api.pokemontcg.io/v2/cards?q=name:${encoded}*&pageSize=6&orderBy=-cardmarket.prices.trendPrice`)
  if (!res.ok) return []
  const data = await res.json()
  const cards = data.data || []

  return cards.map((c: Record<string, unknown>): CardSearchResult => {
    const set = c.set as { name: string; id: string } | undefined
    const images = c.images as { small: string; large: string } | undefined
    const cm = c.cardmarket as { prices?: { trendPrice?: number; lowPrice?: number; avg1?: number } } | undefined
    const tcg = c.tcgplayer as { prices?: Record<string, { market?: number; low?: number; mid?: number }> } | undefined

    let tcgMarket = 0, tcgLow = 0, tcgMid = 0
    if (tcg?.prices) {
      for (const v of Object.values(tcg.prices)) {
        if (v.market && v.market > tcgMarket) { tcgMarket = v.market; tcgLow = v.low || 0; tcgMid = v.mid || 0 }
      }
    }

    return {
      id: String(c.id),
      name: String(c.name),
      game: 'pokemon',
      set: set?.name || '',
      setCode: set?.id || '',
      number: String(c.number || ''),
      rarity: String(c.rarity || 'Rare'),
      imageUrl: images?.large || images?.small || '',
      type: (c.types as string[])?.[0] || 'Colorless',
      prices: {
        cardmarket: cm?.prices?.trendPrice ? { trend: cm.prices.trendPrice, low: cm.prices.lowPrice, avg: cm.prices.avg1, currency: 'EUR' } : undefined,
        tcgplayer: tcgMarket > 0 ? { market: tcgMarket, low: tcgLow, mid: tcgMid, currency: 'USD' } : undefined,
      },
      sourceUrl: `https://www.pokemon.com/tcg`,
    }
  })
}
