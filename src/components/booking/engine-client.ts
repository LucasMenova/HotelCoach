'use client'

/**
 * Cliente do motor de reservas no navegador: sessão anônima do funil,
 * atribuição (UTM / origem, primeiro toque da sessão), deep links (Google
 * Free Booking Links, MCP, widget) e chamadas às rotas /api/book/**.
 */
import { supabase } from '@/lib/supabase'
import { addDays, diffDays, isYmd, toYmd } from '@/lib/booking/format'
import type { Attribution, CalendarDay, EnginePublic, EngineUnavailable, SearchResult } from '@/lib/booking/types'

function storage(kind: 'session' | 'local'): Storage | null {
  try {
    return kind === 'session' ? window.sessionStorage : window.localStorage
  } catch {
    return null
  }
}

function randomId(len = 24): string {
  const a = new Uint8Array(len)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')
}

export function getSessionId(slug: string): string {
  const s = storage('session')
  const key = `mh-book-session:${slug}`
  const cur = s?.getItem(key)
  if (cur && /^[A-Za-z0-9_-]{8,64}$/.test(cur)) return cur
  const id = randomId()
  s?.setItem(key, id)
  return id
}

export function newIdempotencyKey(): string {
  return `ck-${randomId(28)}`
}

const ATTR_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'fbclid', 'embed_host'] as const

/** Primeiro toque da sessão: UTM da URL de entrada + referrer + página. */
export function captureAttribution(slug: string): Attribution {
  const s = storage('session')
  const key = `mh-book-attr:${slug}`
  const params = new URLSearchParams(window.location.search)
  const fromUrl: Attribution = {}
  for (const k of ATTR_KEYS) {
    const v = params.get(k)
    if (v) fromUrl[k] = v.slice(0, 120)
  }
  let ref = ''
  try {
    ref = document.referrer ? new URL(document.referrer).hostname : ''
  } catch {
    ref = ''
  }
  if (ref && ref !== window.location.hostname) fromUrl.referrer = ref
  const hasNew = Object.keys(fromUrl).some((k) => k !== 'referrer')
  const saved = s?.getItem(key)
  if (saved && !hasNew) {
    try {
      return JSON.parse(saved) as Attribution
    } catch {
      /* ignora */
    }
  }
  const attr: Attribution = {
    ...fromUrl,
    landing: window.location.pathname.slice(0, 120),
    device: window.matchMedia?.('(max-width: 640px)').matches ? 'mobile' : 'desktop',
  }
  s?.setItem(key, JSON.stringify(attr))
  return attr
}

export type DeepLink = {
  checkIn?: string
  checkOut?: string
  adults?: number
  children?: number
  rooms?: number
  promo?: string
  roomType?: string
}

function normalizeDate(v: string | null): string | undefined {
  if (!v) return undefined
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v.trim())
  if (!m) return undefined
  const ymd = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  return isYmd(ymd) ? ymd : undefined
}

/**
 * Parâmetros aceitos: checkin/check_in, checkout/check_out ou nights,
 * adults, children, rooms, promo/promo_code, room_type (MCP, widget, Google).
 */
export function readDeepLink(): DeepLink {
  const p = new URLSearchParams(window.location.search)
  const checkIn = normalizeDate(p.get('checkin') ?? p.get('check_in'))
  let checkOut = normalizeDate(p.get('checkout') ?? p.get('check_out'))
  const nights = Number(p.get('nights') ?? p.get('length'))
  if (checkIn && !checkOut && Number.isFinite(nights) && nights > 0) checkOut = addDays(checkIn, Math.min(60, nights))
  const num = (k: string, min: number, max: number) => {
    const n = Math.floor(Number(p.get(k)))
    return Number.isFinite(n) && p.get(k) !== null ? Math.min(max, Math.max(min, n)) : undefined
  }
  return {
    checkIn,
    checkOut: checkIn && checkOut && diffDays(checkIn, checkOut) > 0 ? checkOut : undefined,
    adults: num('adults', 1, 10),
    children: num('children', 0, 8),
    rooms: num('rooms', 1, 8),
    promo: (p.get('promo') ?? p.get('promo_code') ?? '').trim().slice(0, 40) || undefined,
    roomType: (p.get('room_type') ?? p.get('room_type_id') ?? '').trim().slice(0, 80) || undefined,
  }
}

export async function fetchEngine(slug: string): Promise<EnginePublic | EngineUnavailable> {
  const { data, error } = await supabase.rpc('booking_engine_public', { p_slug: slug })
  if (error || !data) return { ok: false, error: 'network' }
  return data as EnginePublic | EngineUnavailable
}

export async function fetchCalendar(slug: string, from: string, to: string, adults: number, children: number) {
  const { data } = await supabase.rpc('booking_calendar', {
    p_slug: slug,
    p_from: from,
    p_to: to,
    p_adults: adults,
    p_children: children,
  })
  const res = data as { ok: boolean; days?: CalendarDay[] } | null
  return res?.ok ? res.days ?? [] : []
}

export async function searchOffers(
  slug: string,
  args: { checkIn: string; checkOut: string; adults: number; children: number; promo?: string; session: string },
): Promise<SearchResult | { ok: false; error: string; value?: number }> {
  const { data, error } = await supabase.rpc('booking_search', {
    p_slug: slug,
    p_check_in: args.checkIn,
    p_check_out: args.checkOut,
    p_adults: args.adults,
    p_children: args.children,
    p_promo_code: args.promo || null,
    p_session_id: args.session,
  })
  if (error || !data) return { ok: false, error: 'network' }
  return data as SearchResult | { ok: false; error: string }
}

export function track(slug: string, step: 'view' | 'select', attribution: Attribution) {
  void supabase.rpc('booking_track', {
    p_slug: slug,
    p_session_id: getSessionId(slug),
    p_step: step,
    p_attribution: attribution,
  })
}

export async function postJson<T>(url: string, body: unknown): Promise<T & { ok: boolean; error?: string; message?: string }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = (await res.json().catch(() => ({}))) as T & { ok: boolean; error?: string }
    return json && typeof json === 'object' ? json : ({ ok: false, error: 'network' } as T & { ok: boolean; error: string })
  } catch {
    return { ok: false, error: 'network' } as T & { ok: boolean; error: string }
  }
}

export function rememberBooking(slug: string, token: string, code: string) {
  storage('local')?.setItem(`mh-book-last:${slug}`, JSON.stringify({ token, code, at: Date.now() }))
}

export function lastBooking(slug: string): { token: string; code: string } | null {
  try {
    const raw = storage('local')?.getItem(`mh-book-last:${slug}`)
    if (!raw) return null
    const v = JSON.parse(raw) as { token: string; code: string }
    return /^[0-9a-f]{64}$/.test(v.token) ? v : null
  } catch {
    return null
  }
}

export function defaultStay(today: string): { checkIn: string; checkOut: string } {
  const base = isYmd(today) ? today : toYmd(new Date())
  return { checkIn: addDays(base, 1), checkOut: addDays(base, 3) }
}

/** Mensagens de erro do motor (códigos do banco → texto calmo). */
export function errorText(code: string | undefined, tt: (k: string, f: string) => string, value?: unknown): string {
  const v = value == null ? '' : String(value)
  switch (code) {
    case 'sold_out':
      return tt('book.err.soldOut', 'Esse quarto acabou de esgotar para as datas escolhidas.')
    case 'price_changed':
      return tt('book.err.priceChanged', 'O valor mudou desde a sua seleção. Confira o novo total.')
    case 'rate_limited':
    case 'too_many_holds':
      return tt('book.err.rateLimited', 'Muitas tentativas seguidas. Aguarde alguns minutos.')
    case 'check_in_in_past':
      return tt('book.err.past', 'A data de chegada já passou.')
    case 'too_late_today':
      return tt('book.err.tooLate', 'Para hoje, reserve com pelo menos {n} horas de antecedência.').replace('{n}', v)
    case 'too_far_in_advance':
      return tt('book.err.tooFar', 'Reservas abertas para até {n} dias.').replace('{n}', v)
    case 'stay_too_long':
      return tt('book.err.tooLong', 'Estadia máxima de {n} noites pelo site.').replace('{n}', v)
    case 'min_los':
      return tt('book.err.minLos', 'Estadia mínima de {n} noites.').replace('{n}', v)
    case 'max_los':
      return tt('book.err.maxLos', 'Estadia máxima de {n} noites nesta tarifa.').replace('{n}', v)
    case 'occupancy':
      return tt('book.err.occupancy', 'Acomoda até {n} pessoas.').replace('{n}', v)
    case 'closed_to_arrival':
      return tt('book.err.cta', 'Sem chegadas nesta data.')
    case 'closed_to_departure':
      return tt('book.err.ctd', 'Sem saídas nesta data.')
    case 'stop_sell':
      return tt('book.err.stopSell', 'Venda fechada nestas datas.')
    case 'advance_purchase':
      return tt('book.err.advance', 'Disponível com {n} dias de antecedência.').replace('{n}', v)
    case 'too_far':
      return tt('book.err.tooFarPlan', 'Disponível só nos {n} dias anteriores à chegada.').replace('{n}', v)
    case 'no_rate':
    case 'plan_not_valid':
      return tt('book.err.noRate', 'Sem tarifa para estas datas.')
    case 'hold_not_found':
    case 'hold_released':
    case 'hold_already_used':
      return tt('book.err.hold', 'Sua seleção expirou. Escolha os quartos de novo.')
    case 'guest_name_invalid':
      return tt('book.err.name', 'Informe nome e sobrenome.')
    case 'guest_email_invalid':
      return tt('book.err.email', 'Confira o e-mail.')
    case 'guest_phone_invalid':
      return tt('book.err.phone', 'Confira o telefone com DDD.')
    case 'guest_document_invalid':
      return tt('book.err.document', 'Confira o CPF (11 dígitos).')
    case 'terms_required':
      return tt('book.err.terms', 'Aceite as condições da reserva para continuar.')
    case 'not_published':
      return tt('book.err.notPublished', 'Reservas online indisponíveis neste momento.')
    case 'extra_unavailable':
    case 'extra_not_applicable':
      return tt('book.err.extra', 'Um dos extras não está disponível para estes quartos.')
    case 'package_unavailable':
      return tt('book.err.package', 'O pacote não vale para estas datas.')
    case 'captcha_failed':
      return tt('book.err.captcha', 'Não foi possível confirmar a verificação de segurança. Aguarde a nova verificação e tente de novo.')
    case 'captcha_pending':
      return tt('book.err.captchaPending', 'Aguarde a verificação de segurança terminar.')
    case 'empty_cart':
      return tt('book.err.emptyCart', 'Escolha ao menos um quarto.')
    case 'too_many_rooms':
      return tt('book.err.tooManyRooms', 'Até {n} quartos por reserva.').replace('{n}', v)
    default:
      return tt('book.err.generic', 'Não foi possível concluir. Tente de novo em um momento.')
  }
}
