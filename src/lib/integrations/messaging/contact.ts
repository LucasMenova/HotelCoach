/**
 * Utilitários de contato e modelos de mensagem — sem segredos, usados no
 * servidor e no navegador.
 *
 * normalizePhone espelha inbox_normalize_phone (migration 107): com "+" ou
 * "00" o número é internacional e fica como está; sem prefixo, 10/11
 * dígitos são Brasil doméstico e ganham o DDI 55.
 */

export function normalizePhone(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim()
  if (!s) return null
  const intl = s.startsWith('+') || s.startsWith('00')
  let digits = s.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  else if (digits.startsWith('0')) digits = digits.slice(1)
  if (!digits) return null
  if (!intl && (digits.length === 10 || digits.length === 11)) return `55${digits}`
  return digits
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null
}

export function firstName(name: string | null | undefined): string {
  const n = (name ?? '').trim()
  return n ? n.split(/\s+/)[0] : ''
}

/** Placeholders {{chave}} na ordem em que aparecem (sem repetir). */
export function templatePlaceholders(body: string): string[] {
  const out: string[] = []
  const re = /\{\{\s*([a-z0-9_]+)\s*\}\}/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(body)) !== null) {
    const key = m[1].toLowerCase()
    if (!out.includes(key)) out.push(key)
  }
  return out
}

export type TemplateContext = {
  guestName?: string | null
  hotelName?: string | null
  checkIn?: string | null // YYYY-MM-DD
  checkOut?: string | null
  reservationCode?: string | null
  checkinLink?: string | null
  surveyLink?: string | null
}

function ddmm(iso?: string | null): string {
  if (!iso) return ''
  const [y, m, d] = iso.slice(0, 10).split('-')
  return y && m && d ? `${d}/${m}` : iso
}

export function templateValues(ctx: TemplateContext): Record<string, string> {
  return {
    guest_first_name: firstName(ctx.guestName),
    guest_name: (ctx.guestName ?? '').trim(),
    hotel_name: (ctx.hotelName ?? '').trim(),
    check_in_date: ddmm(ctx.checkIn),
    check_out_date: ddmm(ctx.checkOut),
    reservation_code: ctx.reservationCode ?? '',
    confirmation_code: ctx.reservationCode ?? '',
    checkin_link: ctx.checkinLink ?? '',
    pre_checkin_url: ctx.checkinLink ?? '',
    survey_link: ctx.surveyLink ?? '',
    review_url: ctx.surveyLink ?? '',
  }
}

/** Preenche {{chave}}; chaves desconhecidas ficam vazias. */
export function fillTemplate(body: string, ctx: TemplateContext): string {
  const values = templateValues(ctx)
  return body
    .replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, k: string) => values[k.toLowerCase()] ?? '')
    .replace(/[ \t]+([,.;:])/g, '$1')
    .trim()
}

/**
 * Variáveis posicionais ({{1}}, {{2}}…) de um template aprovado na Meta, na
 * ordem dos placeholders do modelo local. Valor vazio vira "—" (a Meta
 * recusa parâmetro vazio).
 */
export function templateVariables(body: string, ctx: TemplateContext): string[] {
  const values = templateValues(ctx)
  return templatePlaceholders(body).map((k) => (values[k] ?? '').trim() || '—')
}
