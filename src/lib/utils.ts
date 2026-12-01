import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { format, formatDistanceToNow, isToday, isTomorrow, isPast, type Locale } from 'date-fns'
import { ptBR, enUS, es } from 'date-fns/locale'
import type { Language } from '@/lib/translations'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

const dateFnsLocales: Record<Language, Locale> = { 'pt-BR': ptBR, 'en': enUS, 'es': es }
const bcpLocales: Record<Language, string> = { 'pt-BR': 'pt-BR', 'en': 'en-US', 'es': 'es-ES' }

const dateTokensByLang: Record<Language, { today: string; tomorrow: string; monthFmt: string; dateTimeFmt: string }> = {
  'pt-BR': { today: 'Hoje', tomorrow: 'Amanhã', monthFmt: "d 'de' MMMM", dateTimeFmt: "d 'de' MMM 'às' HH:mm" },
  'en':    { today: 'Today', tomorrow: 'Tomorrow', monthFmt: 'MMMM d', dateTimeFmt: "MMM d 'at' HH:mm" },
  'es':    { today: 'Hoy', tomorrow: 'Mañana', monthFmt: "d 'de' MMMM", dateTimeFmt: "d 'de' MMM 'a las' HH:mm" },
}

export function formatDate(date: Date | string, language: Language = 'pt-BR'): string {
  const d = typeof date === 'string' ? new Date(date) : date
  const tok = dateTokensByLang[language]
  if (isToday(d)) return tok.today
  if (isTomorrow(d)) return tok.tomorrow
  return format(d, tok.monthFmt, { locale: dateFnsLocales[language] })
}

export function formatDateTime(date: Date | string, language: Language = 'pt-BR'): string {
  const d = typeof date === 'string' ? new Date(date) : date
  return format(d, dateTokensByLang[language].dateTimeFmt, { locale: dateFnsLocales[language] })
}

export function formatTime(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date
  return format(d, 'HH:mm')
}

export function formatRelative(date: Date | string, language: Language = 'pt-BR'): string {
  const d = typeof date === 'string' ? new Date(date) : date
  return formatDistanceToNow(d, { locale: dateFnsLocales[language], addSuffix: true })
}

export function getDateFnsLocale(language: Language) {
  return dateFnsLocales[language]
}

export function getBcpLocale(language: Language): string {
  return bcpLocales[language]
}

/**
 * Lê o idioma ativo do localStorage (sem precisar do React context).
 * Útil pra funções que rodam fora de componentes React (helpers,
 * utilitários, formatadores que não recebem `language` como prop).
 *
 * Convenção: o ThemeContext salva em 'hotel-coach-lang' (chave legacy
 * do tempo do Casa Coach — não migrada pra evitar quebrar settings
 * de usuários existentes).
 *
 * Resolution chain:
 *   1. localStorage 'hotel-coach-lang' (set pelo ThemeContext)
 *   2. fallback 'pt-BR' (idioma default Mobius Hotel)
 *
 * Server-side (typeof window === 'undefined') sempre devolve 'pt-BR'.
 */
export function getBcpLocaleNow(): string {
  if (typeof window === 'undefined') return 'pt-BR'
  try {
    const lang = (localStorage.getItem('hotel-coach-lang') || 'pt-BR') as Language
    return bcpLocales[lang] ?? 'pt-BR'
  } catch {
    return 'pt-BR'
  }
}

/** Versão Language-aware (usa enum interno) — pra quando localStorage não rola. */
export function getActiveLanguage(): Language {
  if (typeof window === 'undefined') return 'pt-BR'
  try {
    return (localStorage.getItem('hotel-coach-lang') || 'pt-BR') as Language
  } catch {
    return 'pt-BR'
  }
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value)
}

export function getGreeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'Bom dia'
  if (hour < 18) return 'Boa tarde'
  return 'Boa noite'
}

export function getPriorityLabel(priority: string): string {
  const labels: Record<string, string> = {
    low: 'Baixa',
    medium: 'Média',
    high: 'Alta',
    urgent: 'Urgente',
  }
  return labels[priority] || priority
}

export function getPriorityColor(priority: string): string {
  // Brand v2 — semantic status tokens (brand book §3).
  // low = passive/ready, medium = attention, high/urgent = alert.
  const colors: Record<string, string> = {
    low: 'text-status-ready-text bg-status-ready-soft border-status-ready-border',
    medium: 'text-status-attention-text bg-status-attention-soft border-status-attention-border',
    high: 'text-status-alert-text bg-status-alert-soft border-status-alert-border',
    urgent: 'text-status-alert-text bg-status-alert-soft border-status-alert-border',
  }
  return colors[priority] || 'text-ink-400 bg-bone-100 border-bone-200'
}

export function getStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    pending: 'Pendente',
    in_progress: 'Em andamento',
    completed: 'Concluído',
    overdue: 'Atrasado',
    open: 'Aberto',
    resolved: 'Resolvido',
    registered: 'Registrado',
    pending_approval: 'Aguardando aprovação',
    approved: 'Aprovado',
    rejected: 'Rejeitado',
    active: 'Ativo',
  }
  return labels[status] || status
}

export function getStatusColor(status: string): string {
  // Brand v2 — semantic status tokens (brand book §3).
  // "ready" = success states, "progress" = in-flight, "attention" =
  // pending, "alert" = failure/overdue. No raw tailwind greens/reds.
  const colors: Record<string, string> = {
    completed: 'text-status-ready-text bg-status-ready-soft border-status-ready-border',
    resolved: 'text-status-ready-text bg-status-ready-soft border-status-ready-border',
    approved: 'text-status-ready-text bg-status-ready-soft border-status-ready-border',
    in_progress: 'text-status-progress-text bg-status-progress-soft border-status-progress-border',
    pending: 'text-status-attention-text bg-status-attention-soft border-status-attention-border',
    pending_approval: 'text-status-attention-text bg-status-attention-soft border-status-attention-border',
    overdue: 'text-status-alert-text bg-status-alert-soft border-status-alert-border',
    open: 'text-ink-500 bg-bone-100 border-bone-200',
    rejected: 'text-status-alert-text bg-status-alert-soft border-status-alert-border',
    active: 'text-status-ready-text bg-status-ready-soft border-status-ready-border',
  }
  return colors[status] || 'text-ink-400 bg-bone-100 border-bone-200'
}

export function getCategoryLabel(category: string): string {
  const labels: Record<string, string> = {
    food: 'Alimentos',
    beverage: 'Bebidas',
    cleaning: 'Limpeza',
    amenities: 'Amenities',
    pool: 'Piscina',
    garden: 'Jardim',
    other: 'Outros',
  }
  return labels[category] || category
}

export function getStaffRoleLabel(role: string): string {
  const labels: Record<string, string> = {
    housekeeper: 'Camareira',
    chef: 'Chef',
    gardener: 'Jardineiro',
    pool_tech: 'Técnico de Piscina',
    security: 'Segurança',
    driver: 'Motorista',
    maintenance: 'Manutenção',
    general: 'Geral',
    manager: 'Governanta',
    owner: 'Morador',
  }
  return labels[role] || role
}

const expenseCategoryPtToKey: Record<string, string> = {
  'Alimentação': 'financial.cat.food',
  'Manutenção': 'financial.cat.maintenance',
  'Lavanderia': 'financial.cat.laundry',
  'Jardim/Piscina': 'financial.cat.garden',
  'Veículos': 'financial.cat.vehicles',
  'Amenities': 'financial.cat.amenities',
  'Eventos': 'financial.cat.events',
  'Limpeza': 'financial.cat.cleaning',
  'Outros': 'financial.cat.other',
}

export const expenseCategoryOptions: Array<{ pt: string; key: string }> = [
  { pt: 'Alimentação', key: 'financial.cat.food' },
  { pt: 'Manutenção', key: 'financial.cat.maintenance' },
  { pt: 'Lavanderia', key: 'financial.cat.laundry' },
  { pt: 'Jardim/Piscina', key: 'financial.cat.garden' },
  { pt: 'Veículos', key: 'financial.cat.vehicles' },
  { pt: 'Amenities', key: 'financial.cat.amenities' },
  { pt: 'Eventos', key: 'financial.cat.events' },
  { pt: 'Limpeza', key: 'financial.cat.cleaning' },
  { pt: 'Outros', key: 'financial.cat.other' },
]

export function expenseCategoryKey(pt: string): string {
  return expenseCategoryPtToKey[pt] || 'financial.cat.other'
}

export function isOverdue(date: Date): boolean {
  return isPast(date) && !isToday(date)
}

export function calculateCompletionPercentage(completed: number, total: number): number {
  if (total === 0) return 0
  return Math.round((completed / total) * 100)
}
