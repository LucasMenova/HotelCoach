/**
 * POST /api/feeds/google/[slug]/query?key=<feed_token>
 * Pull / Live pricing: o Google envia um <Query> (Checkin + Nights, ou
 * FirstDate/LastDate + AffectedNights, e PropertyList) e recebe um
 * <Transaction> com os itinerários pedidos. Propriedade desconhecida
 * volta como <InvalidProperty/>.
 */
import { loadGoogleFeed } from '@/lib/booking/server'
import { parseQuery, transactionXml, xmlError, xmlResponse } from '@/lib/booking/google-feed'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function POST(req: Request, { params }: { params: { slug: string } }) {
  const url = new URL(req.url)
  const raw = (await req.text()).slice(0, 200_000)
  const q = parseQuery(raw)
  const from = q.checkin ?? q.firstDate
  if (!from || !q.nights) return xmlError('invalid_query', 400)
  const span = q.firstDate && q.lastDate
    ? Math.max(1, Math.min(180, Math.round((Date.parse(q.lastDate) - Date.parse(q.firstDate)) / 86_400_000) + 1))
    : 1

  const res = await loadGoogleFeed(params.slug, url.searchParams.get('key'), { from, days: span, nights: q.nights })
  if (!res.ok) return xmlError(res.code, res.status)

  const feed = res.feed
  const ours = q.properties.length === 0 || q.properties.includes(feed.hotel_id)
  const results = ours ? feed.results.filter((r) => r.nights === q.nights) : []
  const invalid = q.properties.filter((p) => p !== feed.hotel_id)
  return xmlResponse(transactionXml(feed, results, { invalidProperties: invalid }), 200, 'no-store')
}
