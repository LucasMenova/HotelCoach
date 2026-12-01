/**
 * GET /api/feeds/google/[slug]/hotel-list?key=<feed_token>&lang=pt-BR
 * Hotel List feed (XML) do Google Hotel Center para o hotel do motor.
 * Exige motor publicado + feed do Google ligado em /manager/direct-booking.
 */
import { loadGoogleFeed } from '@/lib/booking/server'
import { hotelListXml, xmlError, xmlResponse } from '@/lib/booking/google-feed'

export const dynamic = 'force-dynamic'

export async function GET(req: Request, { params }: { params: { slug: string } }) {
  const url = new URL(req.url)
  const lang = /^[a-z]{2}(-[A-Z]{2})?$/.test(url.searchParams.get('lang') ?? '') ? url.searchParams.get('lang')! : 'pt-BR'
  const res = await loadGoogleFeed(params.slug, url.searchParams.get('key'), { days: 1, nights: 1 })
  if (!res.ok) return xmlError(res.code, res.status)
  return xmlResponse(hotelListXml(res.feed, lang), 200, 'public, s-maxage=3600, stale-while-revalidate=86400')
}
