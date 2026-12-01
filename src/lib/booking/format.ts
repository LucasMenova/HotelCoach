/**
 * Formatação e utilidades do motor de reservas (navegador e servidor).
 */
import type { MealPlan } from './types'

export function formatBRL(n: number | null | undefined, fraction: 0 | 2 = 2): string {
  const v = Number(n ?? 0)
  return v.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: fraction,
    maximumFractionDigits: fraction,
  })
}

/** AAAA-MM-DD no fuso local do navegador. */
export function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Date local (meia-noite) a partir de AAAA-MM-DD — sem deslocamento de fuso. */
export function parseYmd(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

export function addDays(ymd: string, n: number): string {
  const d = parseYmd(ymd)
  d.setDate(d.getDate() + n)
  return toYmd(d)
}

export function diffDays(a: string, b: string): number {
  return Math.round((parseYmd(b).getTime() - parseYmd(a).getTime()) / 86_400_000)
}

export function isYmd(s: string | null | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseYmd(s).getTime())
}

/** "12 dez" / "12 dez 2027" quando o ano difere do atual. */
export function formatDayMonth(ymd: string, locale = 'pt-BR'): string {
  const d = parseYmd(ymd)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d
    .toLocaleDateString(locale, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
    .replace('.', '')
}

/** "sex, 12 de dezembro" */
export function formatLongDate(ymd: string, locale = 'pt-BR'): string {
  return parseYmd(ymd).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long' }).replace('.', '')
}

export function formatDateTime(iso: string | null | undefined, locale = 'pt-BR'): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  })
}

export function mealPlanLabel(m: MealPlan, tt: (k: string, f: string) => string): string {
  switch (m) {
    case 'cp':
      return tt('book.meal.cp', 'Café da manhã incluso')
    case 'map':
      return tt('book.meal.map', 'Meia pensão')
    case 'ap':
      return tt('book.meal.ap', 'Pensão completa')
    case 'ai':
      return tt('book.meal.ai', 'All inclusive')
    default:
      return tt('book.meal.ep', 'Sem café da manhã')
  }
}

/** Texto (#fff ou petróleo) com contraste AA sobre a cor de destaque do hotel. */
export function onColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return '#FFF8F0'
  const n = parseInt(m[1], 16)
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
  const contrastWhite = 1.05 / (L + 0.05)
  const contrastInk = (L + 0.05) / (0.0228 + 0.05) // #0E2A33
  return contrastWhite >= contrastInk ? '#FFFFFF' : '#0E2A33'
}

export function safeAccent(hex: string | null | undefined): string {
  return hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#BF5216'
}

export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? ''
}

/** Origem da reserva em pt-BR (painel e e-mails). */
export function sourceLabel(source: string | null | undefined): string {
  switch (source) {
    case 'google_hotels':
      return 'Google Hotels'
    case 'google_ads':
      return 'Google Ads'
    case 'google_organic':
      return 'Google orgânico'
    case 'instagram':
      return 'Instagram'
    case 'facebook':
      return 'Facebook'
    case 'site_widget':
      return 'Widget no site'
    case 'whatsapp':
      return 'WhatsApp'
    case 'email':
      return 'E-mail'
    case 'ai_assistant':
      return 'Assistente de IA'
    case 'direct':
    case null:
    case undefined:
      return 'Acesso direto'
    default:
      return source.charAt(0).toUpperCase() + source.slice(1)
  }
}
