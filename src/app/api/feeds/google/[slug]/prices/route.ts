/**
 * GET /api/feeds/google/[slug]/prices?key=<feed_token>&days=60&nights=3&from=AAAA-MM-DD
 * Transaction (preços e disponibilidade) para o Google: um <Result> por
 * check-in × noites (1..nights), menor tarifa vendável para 2 adultos.
 * Baserate = diárias; Tax = taxa de serviço/ISS do motor; indisponível com
 * <Unavailable> (NoVacancy, MinNightStay, ClosedToArrival/Departure).
 * Cache de CDN de 15 min (o Google também consulta por Pull em /query).
 */
import { loadGoogleFeed } from '@/lib/booking/server'
import { transactionXml, xmlError, xmlResponse } from '@/lib/booking/google-feed'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function GET(req: Request, { params }: { params: { slug: string } }) {
  const url = new URL(req.url)
  const days = Math.min(180, Math.max(1, Number(url.searchParams.get('days')) || 60))
  const nights = Math.min(14, Math.max(1, Number(url.searchParams.get('nights')) || 3))
  const from = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('from') ?? '') ? url.searchParams.get('from') : null
  const res = await loadGoogleFeed(params.slug, url.searchParams.get('key'), { from, days, nights })
  if (!res.ok) return xmlError(res.code, res.status)
  return xmlResponse(transactionXml(res.feed, res.feed.results))
}
