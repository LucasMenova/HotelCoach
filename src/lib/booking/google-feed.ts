/**
 * Google Hotel Center — feeds XML do motor direto (Free Booking Links).
 *
 * Formatos (developers.google.com/hotels/hotel-prices, consultado 11/2026):
 *   • Hotel List:  <listings> + <language> + <listing> (id, name,
 *     address format="simple" com <component name="addr1|city|province|
 *     postal_code">, country, phone type="main", category).
 *   • Preços:      <Transaction timestamp id partner> com um <Result> por
 *     itinerário (Property, Checkin, Nights, Baserate currency, Tax,
 *     OtherFees, Refundable). Indisponível: Baserate -1 + <Unavailable>
 *     (<NoVacancy/>, <MinNightStay value="N"/>, <ClosedToArrival/>,
 *     <ClosedToDeparture/>, <InvalidProperty/>).
 *   • Pull/Live:   <Query> com Checkin + Nights (ou FirstDate/LastDate +
 *     AffectedNights) + PropertyList/Property → responde <Transaction>.
 *   • Landing:     <PointsOfSale><PointOfSale id><Match/><URL> com variáveis
 *     (PARTNER-HOTEL-ID) (CHECKINYEAR) (CHECKINMONTH) (CHECKINDAY) (LENGTH)
 *     (NUM-ADULTS) (NUM-CHILDREN) (USER-LANGUAGE); '&' vira '&amp;'.
 */

export type FeedResult = {
  checkin: string
  nights: number
  available: boolean
  baserate: number | null
  tax: number | null
  other_fees: number | null
  refundable: boolean
  refundable_until_days: number | null
  reason: 'min_los' | 'cta' | 'ctd' | 'no_vacancy' | null
  reason_value: number | null
}

export type FeedData = {
  ok: true
  generated_at: string
  currency: 'BRL'
  from: string
  days: number
  max_nights: number
  partner_key: string | null
  hotel_id: string
  property: {
    id: string
    slug: string
    name: string
    location: string | null
    address: string | null
    city: string | null
    province: string | null
    country: string
    phone: string | null
    email: string | null
    star_rating: number | null
    photo_url: string | null
    description: string | null
  }
  results: FeedResult[]
}

export function xmlEscape(s: unknown): string {
  return String(s ?? '').replace(/[<>&'"]/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c] as string,
  )
}

const money = (n: number | null | undefined) => (Number(n ?? 0)).toFixed(2)

export function hotelListXml(feed: FeedData, language = 'pt-BR'): string {
  const p = feed.property
  const addr1 = (p.address ?? p.location ?? '').split('·')[0].trim()
  const postal = /\b\d{5}-?\d{3}\b/.exec(p.address ?? '')?.[0]
  const components = [
    addr1 && `      <component name="addr1">${xmlEscape(addr1)}</component>`,
    p.city && `      <component name="city">${xmlEscape(p.city)}</component>`,
    p.province && `      <component name="province">${xmlEscape(p.province)}</component>`,
    postal && `      <component name="postal_code">${xmlEscape(postal)}</component>`,
  ]
    .filter(Boolean)
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<listings xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.gstatic.com/localfeed/local_feed.xsd">
  <language>${xmlEscape(language)}</language>
  <listing>
    <id>${xmlEscape(feed.hotel_id)}</id>
    <name>${xmlEscape(p.name)}</name>
    <address format="simple">
${components}
    </address>
    <country>${xmlEscape(p.country || 'BR')}</country>
${p.phone ? `    <phone type="main">${xmlEscape(p.phone)}</phone>\n` : ''}    <category>hotel</category>
  </listing>
</listings>
`
}

function resultXml(hotelId: string, r: FeedResult, currency: string): string {
  if (!r.available || r.baserate == null) {
    const reason =
      r.reason === 'min_los' && r.reason_value
        ? `<MinNightStay value="${r.reason_value}"/>`
        : r.reason === 'cta'
          ? '<ClosedToArrival/>'
          : r.reason === 'ctd'
            ? '<ClosedToDeparture/>'
            : '<NoVacancy/>'
    return `  <Result>
    <Property>${xmlEscape(hotelId)}</Property>
    <Checkin>${r.checkin}</Checkin>
    <Nights>${r.nights}</Nights>
    <Baserate>-1</Baserate>
    <Unavailable>${reason}</Unavailable>
  </Result>`
  }
  const refundable = r.refundable
    ? `\n    <Refundable available="true" refundable_until_days="${Math.max(0, r.refundable_until_days ?? 0)}" refundable_until_time="15:00:00"/>`
    : `\n    <Refundable available="false"/>`
  return `  <Result>
    <Property>${xmlEscape(hotelId)}</Property>
    <Checkin>${r.checkin}</Checkin>
    <Nights>${r.nights}</Nights>
    <Baserate currency="${currency}">${money(r.baserate)}</Baserate>
    <Tax currency="${currency}">${money(r.tax)}</Tax>
    <OtherFees currency="${currency}">${money(r.other_fees)}</OtherFees>${refundable}
  </Result>`
}

export function transactionXml(feed: FeedData, results: FeedResult[], opts: { invalidProperties?: string[] } = {}): string {
  const id = `mh-${feed.property.id}-${Date.now().toString(36)}`
  const partner = feed.partner_key ? ` partner="${xmlEscape(feed.partner_key)}"` : ''
  const body = results.map((r) => resultXml(feed.hotel_id, r, feed.currency)).join('\n')
  const invalid = (opts.invalidProperties ?? [])
    .map(
      (pid) => `  <Result>
    <Property>${xmlEscape(pid)}</Property>
    <Checkin>${results[0]?.checkin ?? feed.from}</Checkin>
    <Nights>${results[0]?.nights ?? 1}</Nights>
    <Baserate>-1</Baserate>
    <Unavailable><InvalidProperty/></Unavailable>
  </Result>`,
    )
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<Transaction timestamp="${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}" id="${xmlEscape(id)}"${partner}>
${[body, invalid].filter(Boolean).join('\n')}
</Transaction>
`
}

/** URL de landing (Free Booking Links) com as variáveis do Google. */
export function landingUrlTemplate(appUrl: string, slug: string): string {
  return (
    `${appUrl}/book/${encodeURIComponent(slug)}?hotel=(PARTNER-HOTEL-ID)` +
    '&checkin=(CHECKINYEAR)-(CHECKINMONTH)-(CHECKINDAY)&nights=(LENGTH)' +
    '&adults=(NUM-ADULTS)&children=(NUM-CHILDREN)&lang=(USER-LANGUAGE)' +
    '&utm_source=google&utm_medium=free_booking_link&utm_campaign=hotel_center'
  )
}

export function pointsOfSaleXml(appUrl: string, slug: string): string {
  const url = xmlEscape(landingUrlTemplate(appUrl, slug))
  return `<?xml version="1.0" encoding="UTF-8"?>
<PointsOfSale>
  <PointOfSale id="mobius_direct">
    <Match status="yes"/>
    <URL>${url}</URL>
  </PointOfSale>
</PointsOfSale>
`
}

/** Lê uma Query de preços (Pull/Live) do Google. */
export function parseQuery(xml: string): {
  checkin: string | null
  nights: number | null
  firstDate: string | null
  lastDate: string | null
  properties: string[]
} {
  const tag = (name: string) => new RegExp(`<${name}>\\s*([^<]+?)\\s*</${name}>`, 'i').exec(xml)?.[1] ?? null
  const date = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
  const nights = Number(tag('Nights') ?? tag('AffectedNights'))
  const properties = Array.from(xml.matchAll(/<Property>\s*([^<]+?)\s*<\/Property>/gi), (m) => m[1]).slice(0, 50)
  return {
    checkin: date(tag('Checkin')),
    nights: Number.isFinite(nights) && nights > 0 ? Math.min(30, Math.floor(nights)) : null,
    firstDate: date(tag('FirstDate')),
    lastDate: date(tag('LastDate')),
    properties,
  }
}

export function xmlResponse(xml: string, status = 200, cache = 'public, s-maxage=900, stale-while-revalidate=3600') {
  return new Response(xml, {
    status,
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': cache, 'X-Robots-Tag': 'noindex' },
  })
}

export function xmlError(code: string, status: number) {
  return xmlResponse(`<?xml version="1.0" encoding="UTF-8"?>\n<Error code="${xmlEscape(code)}"/>\n`, status, 'no-store')
}
