'use client'

import { useTheme } from '@/contexts/ThemeContext'

export function useChartColors() {
  const { theme } = useTheme()
  const dark = theme === 'dark'
  return {
    grid: dark ? '#2A3544' : '#E8E0D4',
    axisTick: dark ? '#6B7280' : '#9C8A72',
    tooltipBg: dark ? '#1A2332' : '#FFFFFF',
    tooltipBorder: dark ? '#2A3544' : '#E8E0D4',
    tooltipText: dark ? '#E5E7EB' : '#1B2A3D',
    sage: '#3D7C6F',
    sageLight: dark ? '#2A3544' : '#E8E0D4',
    sand200: dark ? '#2A3544' : '#E8E0D4',
    charcoal: dark ? '#E5E7EB' : '#1B2A3D',
    amber: '#FBBF24',
    red: '#EF4444',
    green: '#22C55E',
    blue: '#3B82F6',
  }
}
