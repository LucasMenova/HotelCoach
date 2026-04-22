import type { CardSearchResult } from './types'

export async function searchYugioh(query: string): Promise<CardSearchResult[]> {
  const encoded = encodeURIComponent(query)
  const res = await fetch(`https://db.ygoprodeck.com/api/v7/cardinfo.php?fname=${encoded}&num=6&offset=0`)
  if (!res.ok) return []
  const data = await res.json()
  const cards = (data.data || []).slice(0, 6)

  return cards.map((c: Record<string, unknown>): CardSearchResult => {
    const images = (c.card_images as Array<{ image_url?: string }>)?.[0]
    const prices = (c.card_prices as Array<Record<string, string>>)?.[0] || {}
    const sets = (c.card_sets as Array<{ set_name?: string; set_code?: string; set_rarity?: string }>)?.[0]
    const cmPrice = parseFloat(prices.cardmarket_price || '0')
    const tcgPrice = parseFloat(prices.tcgplayer_price || '0')

    return {
      id: String(c.id),
      name: String(c.name),
      game: 'yugioh',
      set: sets?.set_name || '',
      setCode: sets?.set_code || '',
      number: '',
      rarity: sets?.set_rarity || String(c.race || 'Rare'),
      imageUrl: images?.image_url || '',
      type: String(c.type || ''),
      prices: {
        cardmarket: cmPrice > 0 ? { trend: cmPrice, currency: 'EUR' } : undefined,
        tcgplayer: tcgPrice > 0 ? { market: tcgPrice, currency: 'USD' } : undefined,
      },
      sourceUrl: `https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=1&sess=1&keyword=${encoded}`,
      attributes: {
        attribute: String(c.attribute || ''),
        atk: String(c.atk ?? ''),
        def: String(c.def ?? ''),
      },
    }
  })
}
