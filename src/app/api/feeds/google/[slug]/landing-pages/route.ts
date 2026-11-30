/**
 * GET /api/feeds/google/[slug]/landing-pages?key=<feed_token>
 * Arquivo de landing pages (Point of Sale) para o Hotel Center: o Free
 * Booking Link abre o motor com datas, hóspedes e UTM preenchidos.
 */
import { appUrl } from '@/lib/appUrl'
import { loadGoogleFeed } from '@/lib/booking/server'
import { pointsOfSaleXml, xmlError, xmlResponse } from '@/lib/booking/google-feed'

export const dynamic = 'force-dynamic'

export async function GET(req: Request, { params }: { params: { slug: string } }) {
  const res = await loadGoogleFeed(params.slug, new URL(req.url).searchParams.get('key'), { days: 1, nights: 1 })
  if (!res.ok) return xmlError(res.code, res.status)
  return xmlResponse(pointsOfSaleXml(appUrl(), res.feed.property.slug), 200, 'public, s-maxage=3600')
}
