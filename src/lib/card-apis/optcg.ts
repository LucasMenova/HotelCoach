import type { CardSearchResult } from './types'

export async function searchOnePiece(query: string): Promise<CardSearchResult[]> {
  try {
    const encoded = encodeURIComponent(query)
    const res = await fetch(`https://optcgapi.com/api/cards?name=${encoded}`, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return []
    const data = await res.json()
    const cards = (Array.isArray(data) ? data : data.data || []).slice(0, 6)

    return cards.map((c: Record<string, unknown>): CardSearchResult => ({
      id: String(c.id || c.cardId || `op-${Date.now()}-${Math.random()}`),
      name: String(c.name || c.cardName || query),
      game: 'one_piece',
      set: String(c.set || c.setName || ''),
      setCode: String(c.setCode || c.set_id || ''),
      number: String(c.number || c.cardNumber || ''),
      rarity: String(c.rarity || 'Rare'),
      imageUrl: String(c.imageUrl || c.image || ''),
      type: String(c.type || c.category || ''),
      prices: {},
      sourceUrl: 'https://en.onepiece-cardgame.com/',
    }))
  } catch {
    return []
  }
}
