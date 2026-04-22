'use client'

import { useTheme } from '@/contexts/ThemeContext'
import {
  formatDate as baseFormatDate,
  formatDateTime as baseFormatDateTime,
  formatRelative as baseFormatRelative,
  getBcpLocale,
  getDateFnsLocale,
} from '@/lib/utils'

export function useLocalizedFormatters() {
  const { language } = useTheme()
  return {
    language,
    formatDate: (d: Date | string) => baseFormatDate(d, language),
    formatDateTime: (d: Date | string) => baseFormatDateTime(d, language),
    formatRelative: (d: Date | string) => baseFormatRelative(d, language),
    bcpLocale: getBcpLocale(language),
    dateFnsLocale: getDateFnsLocale(language),
    toLocaleDate: (d: Date, opts?: Intl.DateTimeFormatOptions) =>
      d.toLocaleDateString(getBcpLocale(language), opts),
  }
}
