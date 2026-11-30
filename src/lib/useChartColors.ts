'use client'

/**
 * Mobius Hotel — cores de gráfico (Recharts / SVG inline).
 *
 * Paleta Möbius: verdigris (marca), ember (ação/destaque), petróleo
 * (estrutura), marfim (neutro). Claro e escuro são escolhidos, não
 * invertidos: cada modo tem seus próprios degraus, validados contra a
 * superfície de vidro do modo (#F7F2E8 claro · #0E2A33 escuro).
 *
 * `series` é a ordem categórica fixa (nunca reciclar por rank quando der
 * pra amarrar à entidade). Validação (dataviz validate_palette, pares
 * adjacentes): claro CVD ΔE 13.8 · visão normal 20.6; escuro CVD ΔE 12.0 ·
 * visão normal 22.5, todos ≥ 3:1 no escuro. A paleta da marca é
 * dessaturada de propósito (o chroma fica abaixo do piso genérico), então
 * todo gráfico com mais de uma série leva legenda com rótulo + valor.
 *
 * Chaves legadas (sage, amber, red, green, blue, charcoal, sand200…) são
 * mantidas com valores da paleta para não quebrar call-sites.
 */
import { useTheme } from '@/contexts/ThemeContext'

const SERIES_LIGHT = ['#1F5C5E', '#D9621C', '#86AFA8', '#963F10', '#4E8580', '#EA9864', '#3E575E', '#AC9E83']
const SERIES_DARK = ['#6FB5AC', '#BF5216', '#B7D0CB', '#D9621C', '#4E8580', '#EA9864', '#5D7479', '#D2C4A8']

export function useChartColors() {
  const { theme } = useTheme()
  const dark = theme === 'dark'
  return {
    // Estrutura — recessiva
    grid: dark ? 'rgba(237, 228, 211, 0.08)' : 'rgba(14, 42, 51, 0.08)',
    axisTick: dark ? '#93A5A6' : '#5D7479',
    cursor: dark ? 'rgba(237, 228, 211, 0.06)' : 'rgba(14, 42, 51, 0.05)',

    // Tooltip — vidro petróleo (escuro) / marfim forte (claro)
    tooltipBg: dark ? 'rgba(12, 38, 46, 0.92)' : 'rgba(250, 246, 238, 0.94)',
    tooltipBorder: dark ? 'rgba(237, 228, 211, 0.14)' : 'rgba(14, 42, 51, 0.10)',
    tooltipText: dark ? '#F4EEE3' : '#0E2A33',
    tooltipShadow: dark
      ? '0 18px 40px -16px rgba(0, 0, 0, 0.6)'
      : '0 14px 34px -16px rgba(14, 42, 51, 0.28)',

    // Texto dentro de SVG
    text: dark ? '#F4EEE3' : '#0E2A33',
    textMuted: dark ? '#93A5A6' : '#5D7479',
    surface: dark ? '#0E2A33' : '#F7F2E8',

    // Família Möbius
    verdigris: dark ? '#6FB5AC' : '#1F5C5E',
    ember: dark ? '#EA8448' : '#D9621C',
    petroleo: dark ? '#A8BABF' : '#0E2A33',
    marfim: dark ? '#D2C4A8' : '#AC9E83',
    series: dark ? SERIES_DARK : SERIES_LIGHT,

    // Semânticos
    positive: dark ? '#6FB5AC' : '#1F5C5E',
    negative: dark ? '#E07A86' : '#B23A48',

    // Legado (mesmos nomes, valores Möbius)
    sage: dark ? '#6FB5AC' : '#1F5C5E',
    sageLight: dark ? 'rgba(111, 181, 172, 0.22)' : '#B7D0CB',
    sand200: dark ? 'rgba(237, 228, 211, 0.12)' : '#E3D8C3',
    charcoal: dark ? '#F4EEE3' : '#0E2A33',
    amber: dark ? '#EA9864' : '#D9621C',
    red: dark ? '#E07A86' : '#B23A48',
    green: dark ? '#6FB5AC' : '#1F5C5E',
    blue: dark ? '#A8BABF' : '#3E575E',
  }
}
