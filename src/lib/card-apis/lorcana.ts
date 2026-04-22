import type { CardSearchResult } from './types'

export async function searchLorcana(query: string): Promise<CardSearchResult[]> {
  try {
    const encoded = encodeURIComponent(query)
    const res = await fetch(`https://api.lorcana-api.com/cards/fetch?search=Name%20eq%20${encoded}`, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return []
    const data = await res.json()
    const cards = (Array.isArray(data) ? data : data.results || []).slice(0, 6)

    return cards.map((c: Record<string, unknown>): CardSearchResult => ({
      id: String(c.Unique_ID || c.id || `lor-${Date.now()}`),
      name: String(c.Name || query),
      game: 'lorcana',
      set: String(c.Set_Name || ''),
      setCode: String(c.Set_ID || ''),
      number: String(c.Card_Num || ''),
      rarity: String(c.Rarity || 'Common'),
      imageUrl: String(c.Image || ''),
      type: String(c.Type || ''),
      prices: {},
      sourceUrl: 'https://www.disneylorcana.com/',
    }))
  } catch {
    return []
  }
}
