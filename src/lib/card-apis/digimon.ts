import type { CardSearchResult } from './types'

export async function searchDigimon(query: string): Promise<CardSearchResult[]> {
  try {
    const encoded = encodeURIComponent(query)
    const res = await fetch(`https://digimoncard.io/api-public/search.php?card=${encoded}&series=Digimon%20Card%20Game`, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return []
    const cards = (await res.json() || []).slice(0, 6)

    return cards.map((c: Record<string, unknown>): CardSearchResult => ({
      id: String(c.cardnumber || `digi-${Date.now()}`),
      name: String(c.name || query),
      game: 'digimon',
      set: String(c.set_name || ''),
      setCode: String(c.cardnumber || '').split('-')[0] || '',
      number: String(c.cardnumber || ''),
      rarity: String(c.cardrarity || 'Rare'),
      imageUrl: String(c.image_url || ''),
      type: String(c.type || ''),
      prices: {},
      sourceUrl: 'https://world.digimoncard.com/',
      attributes: {
        color: String(c.color || ''),
        dp: String(c.dp || ''),
        play_cost: String(c.play_cost || ''),
      },
    }))
  } catch {
    return []
  }
}
