import type { CardSearchResult } from './types'

export async function searchMagic(query: string): Promise<CardSearchResult[]> {
  const encoded = encodeURIComponent(query)
  const res = await fetch(`https://api.scryfall.com/cards/search?q=${encoded}&order=usd&dir=desc`, {
    headers: { 'User-Agent': 'CasaCoach/1.0' },
  })
  if (!res.ok) return []
  const data = await res.json()
  const cards = (data.data || []).slice(0, 6)

  return cards.map((c: Record<string, unknown>): CardSearchResult => {
    const images = c.image_uris as { normal?: string; small?: string; large?: string } | undefined
    const prices = c.prices as { usd?: string; usd_foil?: string; eur?: string; eur_foil?: string } | undefined
    const usd = parseFloat(prices?.usd || prices?.usd_foil || '0')
    const eur = parseFloat(prices?.eur || prices?.eur_foil || '0')

    const faces = c.card_faces as Array<{ image_uris?: { normal?: string } }> | undefined
    const imageUrl = images?.normal || images?.large || faces?.[0]?.image_uris?.normal || ''

    return {
      id: String(c.id),
      name: String(c.name),
      game: 'magic',
      set: String(c.set_name || ''),
      setCode: String(c.set || ''),
      number: String(c.collector_number || ''),
      rarity: String(c.rarity || 'rare'),
      imageUrl,
      type: String(c.type_line || ''),
      prices: {
        tcgplayer: usd > 0 ? { market: usd, currency: 'USD' } : undefined,
        cardmarket: eur > 0 ? { trend: eur, currency: 'EUR' } : undefined,
      },
      sourceUrl: String(c.scryfall_uri || ''),
      attributes: {
        mana_cost: String(c.mana_cost || ''),
        oracle_text: String(c.oracle_text || ''),
      },
    }
  })
}
