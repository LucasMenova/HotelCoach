'use client'

import { useTheme } from '@/contexts/ThemeContext'

export function useChartColors() {
  const { theme } = useTheme()
  const dark = theme === 'dark'
  return {
    grid: dark ? '#2A444C' : '#E3D8C3',
    axisTick: dark ? '#5D7479' : '#7E735F',
    tooltipBg: dark ? '#1A2332' : '#FFFFFF',
    tooltipBorder: dark ? '#2A444C' : '#E3D8C3',
    tooltipText: dark ? '#E5E7EB' : '#1B2A3D',
    sage: '#4E8580',
    sageLight: dark ? '#2A444C' : '#E3D8C3',
    sand200: dark ? '#2A444C' : '#E3D8C3',
    charcoal: dark ? '#E5E7EB' : '#1B2A3D',
    amber: '#FBBF24',
    red: '#EF4444',
    green: '#22C55E',
    blue: '#3B82F6',
  }
}
